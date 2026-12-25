import { getSupabaseAdmin } from "@/lib/supabase/admin";

/**
 * Códigos de premio (tiradas, tarjetas…): todos los que hay cargados en la
 * tienda (`products.codes` / `used_codes`) y en los sorteos
 * (`giveaways.codes` / `used_codes`), con a quién se entregó cada uno.
 *
 * La entrega la hacen solas la puja (auction_settle saca el primer código de
 * `codes` y lo pasa a `used_codes`) y el sorteo (lottery.ts, igual). Aquí solo
 * se lee y se añaden códigos nuevos.
 */

export type CodeTargetType = "product" | "giveaway";

export interface CodeRow {
  code: string;
  targetType: CodeTargetType;
  targetId: number;
  targetName: string;
  status: "available" | "used";
  /** Ganador, si se sabe. */
  username: string | null;
  deliveredAt: number | null;
}

export interface CodeTarget {
  type: CodeTargetType;
  id: number;
  name: string;
  available: number;
  used: number;
  /** Premio de la tienda que no entrega códigos solo (entrega por MP o Steam). */
  manualDelivery: boolean;
  closed: boolean;
}

function asList(value: unknown): string[] {
  return Array.isArray(value) ? value.map((v) => String(v)) : [];
}

export async function getCodesOverview(): Promise<{ rows: CodeRow[]; targets: CodeTarget[] }> {
  const supabase = getSupabaseAdmin();

  const [productsRes, giveawaysRes, ordersRes] = await Promise.all([
    supabase.from("products").select("id, name, delivery_type, codes, used_codes, stock").order("id"),
    supabase
      .from("giveaways")
      .select("id, title, sendable, codes, used_codes, winner, drawn_at, is_closed, end_at")
      .order("id", { ascending: false }),
    supabase
      .from("orders")
      .select("product_id, delivered_code, created_at, user:users!orders_user_id_fkey(username)")
      .not("delivered_code", "is", null),
  ]);
  if (productsRes.error) throw productsRes.error;
  if (giveawaysRes.error) throw giveawaysRes.error;
  if (ordersRes.error) throw ordersRes.error;

  const orderByCode = new Map<string, { username: string | null; at: number | null }>();
  for (const o of ordersRes.data ?? []) {
    const user = (Array.isArray(o.user) ? o.user[0] : o.user) as { username?: string } | null;
    orderByCode.set(`${o.product_id}:${o.delivered_code}`, {
      username: user?.username ?? null,
      at: o.created_at ?? null,
    });
  }

  const winnerIds = Array.from(
    new Set((giveawaysRes.data ?? []).map((g) => g.winner).filter((w): w is number => typeof w === "number"))
  );
  const winners = new Map<number, string>();
  if (winnerIds.length) {
    const { data, error } = await supabase.from("users").select("id, username").in("id", winnerIds);
    if (error) throw error;
    for (const u of data ?? []) winners.set(u.id, u.username);
  }

  const rows: CodeRow[] = [];
  const targets: CodeTarget[] = [];

  for (const p of productsRes.data ?? []) {
    const codes = asList(p.codes);
    const used = asList(p.used_codes);
    if (p.delivery_type === "code" || codes.length || used.length) {
      targets.push({
        type: "product",
        id: p.id,
        name: p.name,
        available: codes.length,
        used: used.length,
        manualDelivery: p.delivery_type !== "code",
        closed: false,
      });
    }
    for (const code of codes) {
      rows.push({ code, targetType: "product", targetId: p.id, targetName: p.name, status: "available", username: null, deliveredAt: null });
    }
    for (const code of used) {
      const order = orderByCode.get(`${p.id}:${code}`);
      rows.push({
        code,
        targetType: "product",
        targetId: p.id,
        targetName: p.name,
        status: "used",
        username: order?.username ?? null,
        deliveredAt: order?.at ?? null,
      });
    }
  }

  for (const g of giveawaysRes.data ?? []) {
    const codes = asList(g.codes);
    const used = asList(g.used_codes);
    const closed = Boolean(g.is_closed) || g.winner !== null;
    if (!closed || codes.length || used.length) {
      targets.push({
        type: "giveaway",
        id: g.id,
        name: g.title,
        available: codes.length,
        used: used.length,
        manualDelivery: false,
        closed,
      });
    }
    for (const code of codes) {
      rows.push({ code, targetType: "giveaway", targetId: g.id, targetName: g.title, status: "available", username: null, deliveredAt: null });
    }
    for (const code of used) {
      rows.push({
        code,
        targetType: "giveaway",
        targetId: g.id,
        targetName: g.title,
        status: "used",
        username: typeof g.winner === "number" ? winners.get(g.winner) ?? null : null,
        deliveredAt: g.drawn_at ?? null,
      });
    }
  }

  return { rows, targets };
}

export class CodesConflictError extends Error {}
export class CodesTargetError extends Error {}

/**
 * Añade códigos al final de la lista de un premio o sorteo. Quita los
 * repetidos y los que ya estén cargados en cualquier otro premio o sorteo
 * (disponibles o entregados), para que nunca se entregue dos veces el mismo.
 *
 * La escritura solo se aplica si nadie ha entregado un código entre la lectura
 * y la escritura (comprueba `used_codes`); si no, CodesConflictError.
 */
export async function addCodes(
  type: CodeTargetType,
  id: number,
  incoming: string[]
): Promise<{ added: number; skipped: number; available: number }> {
  const supabase = getSupabaseAdmin();
  const table = type === "product" ? "products" : "giveaways";

  const clean = Array.from(new Set(incoming.map((c) => c.trim()).filter(Boolean)));

  const [productsRes, giveawaysRes] = await Promise.all([
    supabase.from("products").select("id, codes, used_codes, delivery_type"),
    supabase.from("giveaways").select("id, codes, used_codes, winner, is_closed"),
  ]);
  if (productsRes.error) throw productsRes.error;
  if (giveawaysRes.error) throw giveawaysRes.error;

  const known = new Set<string>();
  for (const r of [...(productsRes.data ?? []), ...(giveawaysRes.data ?? [])]) {
    for (const c of asList(r.codes)) known.add(c);
    for (const c of asList(r.used_codes)) known.add(c);
  }

  const target =
    type === "product"
      ? (productsRes.data ?? []).find((p) => p.id === id)
      : (giveawaysRes.data ?? []).find((g) => g.id === id);
  if (!target) throw new CodesTargetError("No existe ese premio o sorteo");
  if (type === "giveaway") {
    const g = target as { winner: number | null; is_closed: boolean | null };
    if (g.winner !== null || g.is_closed) throw new CodesTargetError("Ese sorteo ya está cerrado");
  }

  const fresh = clean.filter((c) => !known.has(c));
  const current = asList(target.codes);
  const usedBefore = asList(target.used_codes);

  if (fresh.length === 0) {
    return { added: 0, skipped: clean.length, available: current.length };
  }

  const update: Record<string, unknown> = { codes: [...current, ...fresh] };
  // Un premio de la tienda con códigos los entrega solo; un sorteo, igual.
  if (type === "product") {
    update.delivery_type = "code";
    update.sendable = true;
  } else {
    update.sendable = true;
  }

  let query = supabase.from(table).update(update).eq("id", id);
  query =
    target.used_codes === null || target.used_codes === undefined
      ? query.is("used_codes", null)
      : query.eq("used_codes", JSON.stringify(usedBefore));
  // Tampoco si otro admin ha cambiado la lista de libres entre medias: si no,
  // los códigos que añadió se perderían al escribir encima.
  query =
    target.codes === null || target.codes === undefined
      ? query.is("codes", null)
      : query.eq("codes", JSON.stringify(current));
  const { data, error } = await query.select("id");
  if (error) throw error;
  if (!data?.length) {
    throw new CodesConflictError("Los códigos de ese premio acaban de cambiar. Vuelve a intentarlo.");
  }

  return { added: fresh.length, skipped: clean.length - fresh.length, available: current.length + fresh.length };
}

/**
 * Marca como usado un código entregado a mano: sale de `codes` y pasa a
 * `used_codes`, así ya no se entrega solo. Solo escribe si la lista no ha
 * cambiado entre medias.
 */
export async function markCodeUsed(type: CodeTargetType, id: number, code: string): Promise<void> {
  const supabase = getSupabaseAdmin();
  const table = type === "product" ? "products" : "giveaways";

  const { data: row, error } = await supabase.from(table).select("codes, used_codes").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!row) throw new CodesTargetError("No existe ese premio o sorteo");

  const codes = asList(row.codes);
  if (!codes.includes(code)) throw new CodesConflictError("Ese código ya no está libre en ese premio");

  const { data, error: updateError } = await supabase
    .from(table)
    .update({ codes: codes.filter((c) => c !== code), used_codes: [...asList(row.used_codes), code] })
    .eq("id", id)
    .eq("codes", JSON.stringify(codes))
    .select("id");
  if (updateError) throw updateError;
  if (!data?.length) throw new CodesConflictError("Se acaba de entregar un código de ese premio. Vuelve a intentarlo.");
}
