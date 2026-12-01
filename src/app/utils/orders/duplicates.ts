import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { isMissingFunction } from "@/app/utils/products/currency";

/**
 * Cuentas repetidas (migración 0040). Cada pedido guarda el correo de entrega,
 * las cuentas de casino y la última IP del ganador; `orders_duplicate_flags`
 * dice si coinciden con los de otra cuenta. Son solo avisos para el panel: no
 * bloquean ninguna entrega. Mientras la migración no esté aplicada, no hay
 * avisos y todo sigue como antes.
 */

export type DuplicateFlag = {
  type: "email" | "casino" | "ip";
  text: string;
  /** Las otras cuentas con las que coincide. */
  users: { id: number; username: string }[];
};

export type OrderWinnerSnapshot = {
  delivery_email: string | null;
  casino_accounts: { casino: string; username: string; status: string }[];
  winner_ip: string | null;
};

type FlagRow = { order_id: number; flags: DuplicateFlag[] | null };

/** Avisos por pedido (id -> avisos). Sin `orderIds`, los de todos los pedidos sin cancelar. */
export async function getOrderDuplicateFlags(orderIds?: number[]): Promise<Map<number, DuplicateFlag[]>> {
  const result = new Map<number, DuplicateFlag[]>();
  if (orderIds && orderIds.length === 0) return result;

  const { data, error } = await getSupabaseAdmin().rpc("orders_duplicate_flags", {
    p_order_ids: orderIds ?? null,
  });
  if (error) {
    if (!isMissingFunction(error, "orders_duplicate_flags")) {
      console.error("Error loading duplicate account flags:", error);
    }
    return result;
  }
  for (const row of (data ?? []) as FlagRow[]) {
    if (Array.isArray(row.flags) && row.flags.length > 0) result.set(Number(row.order_id), row.flags);
  }
  return result;
}

/** Lo guardado en el pedido sobre su ganador; null si falta la migración 0040. */
export async function getOrderWinnerSnapshot(orderId: number): Promise<OrderWinnerSnapshot | null> {
  const { data, error } = await getSupabaseAdmin()
    .from("orders")
    .select("delivery_email, casino_accounts, winner_ip")
    .eq("id", orderId)
    .limit(1);
  // Sin las columnas (migración sin aplicar) la consulta falla: no hay nada que enseñar.
  if (error || !data?.[0]) return null;
  const row = data[0] as { delivery_email?: string | null; casino_accounts?: unknown; winner_ip?: string | null };
  return {
    delivery_email: row.delivery_email ?? null,
    casino_accounts: Array.isArray(row.casino_accounts)
      ? (row.casino_accounts as OrderWinnerSnapshot["casino_accounts"])
      : [],
    winner_ip: row.winner_ip ?? null,
  };
}

const IP_PATTERN = /^[0-9a-f:.]{3,45}$/i;

/**
 * IP del visitante que reenvía la web en `x-client-ip` (el back solo recibe
 * peticiones del servidor de la web, con el bearer compartido). null si no viene
 * o no parece una IP.
 */
export function clientIpFromHeaders(headers: Headers): string | null {
  const value = (headers.get("x-client-ip") ?? "").split(",")[0].trim();
  return IP_PATTERN.test(value) ? value.toLowerCase() : null;
}

/**
 * IP de quien llama directamente al back (la extensión): la pone Vercel y no se
 * puede falsear. null si no viene o no parece una IP.
 */
export function directClientIp(headers: Headers): string | null {
  const value = (headers.get("x-vercel-forwarded-for") ?? headers.get("x-real-ip") ?? headers.get("x-forwarded-for") ?? "")
    .split(",")[0]
    .trim();
  return IP_PATTERN.test(value) ? value.toLowerCase() : null;
}

/** Apunta la IP desde la que actúa un usuario. Nunca lanza: es un dato de apoyo. */
export async function recordUserIp(userId: number, ip: string | null): Promise<void> {
  if (!ip) return;
  try {
    const { error } = await getSupabaseAdmin().rpc("user_ip_touch", { p_user_id: userId, p_ip: ip });
    if (error && !isMissingFunction(error, "user_ip_touch")) {
      console.error("Error recording user IP:", error.message);
    }
  } catch (error) {
    console.error("Error recording user IP:", error instanceof Error ? error.message : "unknown");
  }
}

export type SharedIp = {
  ip: string;
  lastSeen: number;
  /** Otras cuentas que han usado esa misma IP. */
  users: { id: number; username: string }[];
};

/**
 * IPs de un usuario que también ha usado otra cuenta (ficha del usuario en el
 * panel). Solo un aviso: una IP compartida puede ser una casa o un móvil (CGNAT).
 * [] si falta la tabla (migración 0040) o algo falla.
 */
export async function getSharedIps(userId: number): Promise<SharedIp[]> {
  try {
    const db = getSupabaseAdmin();
    const { data: mine, error } = await db
      .from("user_ips")
      .select("ip, last_seen")
      .eq("user_id", userId)
      .order("last_seen", { ascending: false })
      .limit(50);
    if (error || !mine?.length) return [];
    const ips = (mine as Array<{ ip: string; last_seen: number }>).map((r) => r.ip);
    const { data: others, error: othersError } = await db
      .from("user_ips")
      .select("ip, user_id, users(username)")
      .in("ip", ips)
      .neq("user_id", userId)
      .limit(200);
    if (othersError || !others?.length) return [];
    const byIp = new Map<string, SharedIp["users"]>();
    for (const row of others as unknown as Array<{ ip: string; user_id: number; users: { username: string } | { username: string }[] | null }>) {
      const u = Array.isArray(row.users) ? row.users[0] : row.users;
      const list = byIp.get(row.ip) ?? [];
      list.push({ id: Number(row.user_id), username: u?.username ?? `#${row.user_id}` });
      byIp.set(row.ip, list);
    }
    return (mine as Array<{ ip: string; last_seen: number }>)
      .filter((r) => byIp.has(r.ip))
      .map((r) => ({ ip: r.ip, lastSeen: Number(r.last_seen), users: byIp.get(r.ip)! }));
  } catch {
    return [];
  }
}
