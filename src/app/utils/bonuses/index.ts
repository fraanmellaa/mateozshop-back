import { getSupabaseAdmin } from "@/lib/supabase/admin";

import { DEFAULT_COUNTRY, bonusesForCountry, isSpainBonus } from "./countries";

export { DEFAULT_COUNTRY };

export interface PublicBonus {
  id: number;
  casino_name: string;
  offer: string;
  description: string | null;
  image: string | null;
  url: string | null;
  color: string | null;
  button_text: string | null;
  featured: boolean;
  conditions: string | null;
  /** Euros de primer depósito que pide este casino para verificarse. */
  verify_min_deposit: number;
}

export interface Bonus extends PublicBonus {
  countries: string[];
  blocked_countries: string[];
  position: number;
  is_active: boolean;
  created_at: number;
  updated_at: number;
}

export interface BonusInput {
  casino_name: string;
  offer: string;
  description?: string | null;
  image?: string | null;
  url?: string | null;
  color?: string | null;
  button_text?: string | null;
  featured?: boolean;
  conditions?: string | null;
  verify_min_deposit?: number;
  countries?: string[];
  blocked_countries?: string[];
  position?: number;
  is_active?: boolean;
}

const BASE_COLUMNS = "id, casino_name, offer, description, image, url, color, button_text, featured, conditions";
const ADMIN_EXTRA = "countries, blocked_countries, position, is_active, created_at, updated_at";

/** Depósito mínimo para verificarse cuando el casino no tiene otro puesto. */
export const DEFAULT_VERIFY_MIN_DEPOSIT = 30;

// La columna `verify_min_deposit` llega con la migración 0041. Hasta que se
// aplique, las consultas se repiten sin ella y se usan estos valores (los
// mismos que deja puestos la migración). Después solo manda la columna.
const MIN_DEPOSIT_BEFORE_MIGRATION: Record<string, number> = { "casino gran madrid": 50 };
let hasMinDepositColumn: boolean | null = null;

const publicColumns = (withMin: boolean) => (withMin ? `${BASE_COLUMNS}, verify_min_deposit` : BASE_COLUMNS);
const adminColumns = (withMin: boolean) => `${publicColumns(withMin)}, ${ADMIN_EXTRA}`;

const isMissingColumn = (error: { code?: string; message?: string } | null) =>
  !!error && (error.code === "42703" || error.code === "PGRST204" || /verify_min_deposit/.test(error.message ?? ""));

/**
 * Ejecuta una consulta de bonos con la columna del depósito mínimo y, si la
 * columna aún no existe, la repite sin ella.
 */
async function withMinDeposit<T>(
  run: (withMin: boolean) => PromiseLike<{ data: T; error: { code?: string; message?: string } | null }>
) {
  if (hasMinDepositColumn !== false) {
    const first = await run(true);
    if (!isMissingColumn(first.error)) {
      if (!first.error) hasMinDepositColumn = true;
      return first;
    }
    hasMinDepositColumn = false;
    // Se vuelve a comprobar pasado un minuto, por si ya se aplicó la migración.
    setTimeout(() => {
      hasMinDepositColumn = null;
    }, 60_000).unref?.();
  }
  return run(false);
}

/** Rellena el depósito mínimo de una fila leída sin la columna. */
function fillMinDeposit<T extends { casino_name: string; verify_min_deposit?: number | null }>(row: T) {
  const fallback =
    MIN_DEPOSIT_BEFORE_MIGRATION[row.casino_name.trim().toLowerCase()] ?? DEFAULT_VERIFY_MIN_DEPOSIT;
  return { ...row, verify_min_deposit: Number(row.verify_min_deposit ?? fallback) };
}

/**
 * Depósito mínimo de cada casino, por nombre en minúsculas (panel de
 * Verificaciones). Solo los casinos de España: la verificación no existe fuera
 * y un casino de otro país puede llamarse igual.
 */
export async function getMinDepositByCasino(): Promise<Record<string, number>> {
  const { data, error } = await withMinDeposit((withMin) =>
    getSupabaseAdmin()
      .from("bonuses")
      .select(
        withMin
          ? "casino_name, countries, blocked_countries, verify_min_deposit"
          : "casino_name, countries, blocked_countries"
      )
  );
  if (error) throw error;
  const out: Record<string, number> = {};
  type Row = { casino_name: string; countries: string[]; blocked_countries: string[]; verify_min_deposit?: number };
  for (const row of (data ?? []) as unknown as Row[]) {
    if (!isSpainBonus(row)) continue;
    out[row.casino_name.trim().toLowerCase()] = fillMinDeposit(row).verify_min_deposit;
  }
  return out;
}

/** Nombres de los casinos activos de España: los únicos en los que cabe verificarse. */
export async function getSpainCasinoNames(): Promise<string[]> {
  const { data, error } = await getSupabaseAdmin()
    .from("bonuses")
    .select("casino_name, countries, blocked_countries")
    .eq("is_active", true);
  if (error) throw error;
  type Row = { casino_name: string; countries: string[]; blocked_countries: string[] };
  return ((data ?? []) as unknown as Row[]).filter(isSpainBonus).map((row) => String(row.casino_name).trim());
}

const nowSeconds = () => Math.floor(Date.now() / 1000);

/**
 * Bonos visibles para un país (null = desconocido -> ES), en el orden de la
 * web. Quién ve qué lo decide `bonusesForCountry` (./countries).
 */
export async function getActiveBonuses(
  country: string | null
): Promise<PublicBonus[]> {
  const { data, error } = await withMinDeposit((withMin) =>
    getSupabaseAdmin()
      .from("bonuses")
      .select(`${publicColumns(withMin)}, is_active, countries, blocked_countries`)
      .eq("is_active", true)
      .order("position", { ascending: true })
      .order("id", { ascending: true })
  );

  if (error) throw error;
  return bonusesForCountry((data ?? []) as unknown as Bonus[], country)
    .map(fillMinDeposit)
    .map(
      ({ id, casino_name, offer, description, image, url, color, button_text, featured, conditions, verify_min_deposit }) => ({
        id,
        casino_name,
        offer,
        description,
        image,
        url,
        color,
        button_text,
        featured,
        conditions,
        verify_min_deposit,
      })
    );
}

/** Todos los bonos (panel). */
export async function getAllBonuses(): Promise<Bonus[]> {
  const { data, error } = await withMinDeposit((withMin) =>
    getSupabaseAdmin()
      .from("bonuses")
      .select(adminColumns(withMin))
      .order("position", { ascending: true })
      .order("id", { ascending: true })
  );

  if (error) throw error;
  return ((data ?? []) as unknown as Bonus[]).map(fillMinDeposit);
}

export async function createBonus(input: BonusInput): Promise<Bonus> {
  const now = nowSeconds();
  const { data, error } = await withMinDeposit((withMin) =>
    getSupabaseAdmin()
    .from("bonuses")
    .insert({
      ...(withMin ? { verify_min_deposit: input.verify_min_deposit ?? DEFAULT_VERIFY_MIN_DEPOSIT } : {}),
      casino_name: input.casino_name,
      offer: input.offer,
      description: input.description ?? null,
      image: input.image ?? null,
      url: input.url ?? null,
      color: input.color ?? null,
      button_text: input.button_text ?? null,
      featured: input.featured ?? false,
      conditions: input.conditions ?? null,
      countries: input.countries ?? [],
      blocked_countries: input.blocked_countries ?? [],
      position: input.position ?? 0,
      is_active: input.is_active ?? true,
      created_at: now,
      updated_at: now,
    })
    .select(adminColumns(withMin))
    .single()
  );

  if (error) throw error;
  return fillMinDeposit(data as unknown as Bonus);
}

/** Actualización parcial. Devuelve null si el bono no existe. */
export async function updateBonus(
  id: number,
  input: Partial<BonusInput>
): Promise<Bonus | null> {
  const patch: Record<string, unknown> = { updated_at: nowSeconds() };
  for (const key of [
    "casino_name",
    "offer",
    "description",
    "image",
    "url",
    "color",
    "button_text",
    "featured",
    "conditions",
    "countries",
    "blocked_countries",
    "position",
    "is_active",
  ] as const) {
    if (input[key] !== undefined) patch[key] = input[key];
  }

  const { data, error } = await withMinDeposit((withMin) =>
    getSupabaseAdmin()
      .from("bonuses")
      .update(
        withMin && input.verify_min_deposit !== undefined
          ? { ...patch, verify_min_deposit: input.verify_min_deposit }
          : patch
      )
      .eq("id", id)
      .select(adminColumns(withMin))
      .maybeSingle()
  );

  if (error) throw error;
  return data ? fillMinDeposit(data as unknown as Bonus) : null;
}

/** Devuelve false si el bono no existía. */
export async function deleteBonus(id: number): Promise<boolean> {
  const { data, error } = await getSupabaseAdmin()
    .from("bonuses")
    .delete()
    .eq("id", id)
    .select("id");

  if (error) throw error;
  return (data ?? []).length > 0;
}

/** Guarda el orden de la web: el primero de `ids` pasa a ser el 1. */
export async function reorderBonuses(ids: number[]): Promise<void> {
  const now = nowSeconds();
  const supabase = getSupabaseAdmin();
  const current = await getAllBonuses();
  const byId = new Map(current.map((bonus) => [bonus.id, bonus]));
  // Los que no vengan en la lista se quedan detrás, en su orden de antes.
  const order = [...ids.filter((id) => byId.has(id)), ...current.map((b) => b.id).filter((id) => !ids.includes(id))];
  await Promise.all(
    order.map((id, index) =>
      byId.get(id)?.position === index + 1
        ? null
        : supabase
            .from("bonuses")
            .update({ position: index + 1, updated_at: now })
            .eq("id", id)
            .then(({ error }) => {
              if (error) throw error;
            })
    )
  );
}
