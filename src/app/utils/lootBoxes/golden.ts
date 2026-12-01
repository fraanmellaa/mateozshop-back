import { z } from "zod";

import { getSupabaseAdmin } from "@/lib/supabase/admin";

import { pickByWeight, type Uniform } from "./draw";
import { LootBoxError, zodMessage } from "./rules";

/**
 * «Dorados» (migración 0062): la lista de cuchillos que puede dar el premio
 * dorado de las cajas. Cada cuchillo lleva:
 *  · `weight`: cuánto sale al tocar el dorado (siempre > 0; se sortea entre
 *    todos los activos, con la aleatoriedad verificable de la caja, cursor 2).
 *  · `strip_weight`: cuánto se ve en la tira de la animación (solo aspecto).
 *  · `units`: los que tiene MateoZ. Con 0 puede salir igual: el pedido queda
 *    pendiente marcado «comprar».
 * Los pesos nunca salen a la web (MateoZ no publica probabilidades).
 */

export type GoldenKnife = {
  id: number;
  name: string;
  finish: string | null;
  wear: string | null;
  image: string | null;
  weight: number;
  strip_weight: number;
  units: number;
  is_active: boolean;
  position: number;
  created_at: number;
  updated_at: number;
};

/** Lo que ve la web: sin pesos de premio ni unidades. */
export type PublicKnife = {
  id: number;
  name: string;
  finish: string | null;
  wear: string | null;
  image: string | null;
  /** Cuánto se ve en la tira (1–100): solo aspecto, no es la probabilidad. */
  strip_weight: number;
};

export const knifeLabel = (k: { name: string; finish: string | null; wear: string | null }) =>
  `${k.name}${k.finish ? ` | ${k.finish}` : ""}${k.wear ? ` (${k.wear})` : ""}`;

const text = (max: number) =>
  z
    .union([z.string().max(max, `Máximo ${max} caracteres`), z.null()])
    .transform((v) => (v === null || v.trim() === "" ? null : v.trim()));

const knifeShape = {
  name: z.string().trim().min(1, "El nombre es obligatorio").max(120, "El nombre admite 120 caracteres"),
  finish: text(60),
  wear: text(40),
  image: z
    .union([z.string(), z.null()])
    .transform((v) => (v === null || v.trim() === "" ? null : v.trim()))
    .refine((v) => v === null || (v.length <= 2000 && /^https:\/\/\S+$/i.test(v)), {
      message: "La imagen debe ser una URL https:// válida o estar vacía",
    }),
  weight: z
    .number({ error: "El peso debe ser un número" })
    .gt(0, "El peso tiene que ser mayor que 0 (puede ser muy pequeño, p. ej. 0,0001)")
    .max(1_000_000, "Peso demasiado alto"),
  strip_weight: z
    .number({ error: "La aparición en la tira debe ser un número" })
    .int("La aparición en la tira debe ser un entero")
    .min(1, "La aparición en la tira va de 1 a 100")
    .max(100, "La aparición en la tira va de 1 a 100"),
  units: z.number({ error: "Las unidades deben ser un número" }).int().min(0, "Las unidades no pueden ser negativas").max(1000),
  is_active: z.boolean(),
  position: z.number().int().min(-100000).max(100000),
};

export const createKnifeSchema = z.object({
  ...knifeShape,
  finish: knifeShape.finish.optional(),
  wear: knifeShape.wear.optional(),
  image: knifeShape.image.optional(),
  strip_weight: knifeShape.strip_weight.default(10),
  units: knifeShape.units.default(0),
  is_active: knifeShape.is_active.default(true),
  position: knifeShape.position.default(0),
});
export const updateKnifeSchema = z.object(knifeShape).partial();

const nowSeconds = () => Math.floor(Date.now() / 1000);

const toKnife = (row: Record<string, unknown>): GoldenKnife => ({
  id: Number(row.id),
  name: String(row.name ?? ""),
  finish: (row.finish as string | null) ?? null,
  wear: (row.wear as string | null) ?? null,
  image: (row.image as string | null) ?? null,
  weight: Number(row.weight) || 0,
  strip_weight: Number(row.strip_weight) || 1,
  units: Number(row.units) || 0,
  is_active: Boolean(row.is_active),
  position: Number(row.position) || 0,
  created_at: Number(row.created_at) || 0,
  updated_at: Number(row.updated_at) || 0,
});

/** ¿Falta la tabla (migración 0062 sin aplicar)? */
export function isMissingGoldenTable(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    /golden_knives/i.test(String(error.message || "")) && /does not exist|could not find/i.test(String(error.message || ""))
  );
}

/** Toda la lista (panel). [] si falta la migración. */
export async function listGoldenKnives(): Promise<GoldenKnife[]> {
  const { data, error } = await getSupabaseAdmin()
    .from("golden_knives")
    .select("*")
    .order("position", { ascending: true })
    .order("id", { ascending: true });
  if (error) {
    if (isMissingGoldenTable(error)) return [];
    throw error;
  }
  return ((data || []) as Record<string, unknown>[]).map(toKnife);
}

/** Los activos (los que pueden tocar). */
export async function activeGoldenKnives(): Promise<GoldenKnife[]> {
  return (await listGoldenKnives()).filter((k) => k.is_active && k.weight > 0);
}

export const toPublicKnife = (k: GoldenKnife): PublicKnife => ({
  id: k.id,
  name: k.name,
  finish: k.finish,
  wear: k.wear,
  image: k.image,
  strip_weight: k.strip_weight,
});

// ───────────── ¿se publican las probabilidades? (app_settings «golden_knives») ─────────────

const SETTINGS_KEY = "golden_knives";

/** Si la web enseña la probabilidad de cada cuchillo. Apagado por defecto. */
export async function getShowKnifeChances(): Promise<boolean> {
  const { data, error } = await getSupabaseAdmin().from("app_settings").select("value").eq("key", SETTINGS_KEY).limit(1);
  if (error) return false;
  return (data?.[0]?.value as { showChances?: unknown } | undefined)?.showChances === true;
}

export async function setShowKnifeChances(show: boolean): Promise<void> {
  const { error } = await getSupabaseAdmin()
    .from("app_settings")
    .upsert({ key: SETTINGS_KEY, value: { showChances: show }, updated_at: nowSeconds() }, { onConflict: "key" });
  if (error) throw error;
}

/** Lista para la web; con `withChances`, la probabilidad de cada uno en % (peso / suma de pesos). */
export function publicKnives(knives: GoldenKnife[], withChances: boolean): Array<PublicKnife & { chance?: number }> {
  const total = knives.reduce((sum, k) => sum + k.weight, 0);
  return knives.map((k) => ({
    ...toPublicKnife(k),
    ...(withChances && total > 0 ? { chance: (k.weight / total) * 100 } : {}),
  }));
}

/** Sorteo del cuchillo, con el mismo generador verificable de la caja (cursor 2). */
export function drawKnife<T extends { weight: number }>(knives: T[], uniform: Uniform): T | null {
  return pickByWeight(knives.filter((k) => k.weight > 0), uniform, 2);
}

function parse<T>(result: { success: true; data: T } | { success: false; error: z.ZodError }): T {
  if (!result.success) throw new LootBoxError("VALIDATION_ERROR", zodMessage(result.error));
  return result.data;
}

export async function createGoldenKnife(input: unknown): Promise<GoldenKnife> {
  const data = parse(createKnifeSchema.safeParse(input));
  const now = nowSeconds();
  const { data: row, error } = await getSupabaseAdmin()
    .from("golden_knives")
    .insert({ ...data, finish: data.finish ?? null, wear: data.wear ?? null, image: data.image ?? null, created_at: now, updated_at: now })
    .select("*")
    .single();
  if (error) throw error;
  return toKnife(row as Record<string, unknown>);
}

export async function updateGoldenKnife(id: number, input: unknown): Promise<GoldenKnife> {
  const patch = parse(updateKnifeSchema.safeParse(input));
  const { data, error } = await getSupabaseAdmin()
    .from("golden_knives")
    .update({ ...patch, updated_at: nowSeconds() })
    .eq("id", id)
    .select("*");
  if (error) throw error;
  if (!data?.length) throw new LootBoxError("PRIZE_NOT_FOUND", "Ese cuchillo no existe.", 404);
  return toKnife(data[0] as Record<string, unknown>);
}

/** Borra un cuchillo; las aperturas que ya lo dieron conservan su nombre. */
export async function deleteGoldenKnife(id: number): Promise<void> {
  const { error } = await getSupabaseAdmin().from("golden_knives").delete().eq("id", id);
  if (error) throw error;
}

// ───────────── buscador de imágenes (JSON público de ByMykel/CSGO-API) ─────────────

const SKINS_URL = "https://raw.githubusercontent.com/ByMykel/CSGO-API/main/public/api/en/skins.json";

/** Nombres en español de los cuchillos y acabados más comunes (para buscar en español). */
export const KNIFE_NAMES_ES: Record<string, string> = {
  "Navaja Knife": "Navaja",
  "Gut Knife": "Gut",
  "Nomad Knife": "Nómada",
  "Survival Knife": "Superviviente",
  "Bowie Knife": "Bowie",
  "Falchion Knife": "Falchion",
  "Shadow Daggers": "Dagas Sombrías",
  "Paracord Knife": "Paracord",
  "Skeleton Knife": "Esqueleto",
  "Stiletto Knife": "Stiletto",
  "Talon Knife": "Talon",
  "Ursus Knife": "Ursus",
  "Huntsman Knife": "Huntsman",
  "Flip Knife": "Flip",
  "M9 Bayonet": "M9 Bayoneta",
  Bayonet: "Bayoneta",
  Karambit: "Karambit",
  "Butterfly Knife": "Mariposa",
  "Classic Knife": "Clásico",
  "Kukri Knife": "Kukri",
};
export const FINISH_NAMES_ES: Record<string, string> = {
  "Tiger Tooth": "Diente de tigre",
  Fade: "Fundido",
  Slaughter: "Matanza",
  Marble: "Mármol",
  "Marble Fade": "Mármol fundido",
  Ultraviolet: "Ultravioleta",
  "Boreal Forest": "Boreal Forest",
  "Forest DDPAT": "Forest DDPAT",
};
const WEAR_ES: Record<string, string> = {
  "Factory New": "Recién fabricado",
  "Minimal Wear": "Casi nuevo",
  "Field-Tested": "Algo desgastado",
  "Well-Worn": "Bastante desgastado",
  "Battle-Scarred": "Deplorable",
};

export type SkinResult = { name: string; finish: string | null; wears: string[]; image: string };

type RawSkin = {
  name?: string;
  image?: string;
  phase?: string | null;
  category?: { name?: string };
  weapon?: { name?: string };
  pattern?: { name?: string } | null;
  wears?: { name?: string }[];
};

let skinsCache: { at: number; items: Array<SkinResult & { q: string }> } | null = null;
const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

async function loadKnifeSkins(): Promise<Array<SkinResult & { q: string }>> {
  if (skinsCache && Date.now() - skinsCache.at < 24 * 3600_000) return skinsCache.items;
  const response = await fetch(SKINS_URL, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`skins.json: ${response.status}`);
  const raw = (await response.json()) as RawSkin[];
  const items: Array<SkinResult & { q: string }> = [];
  for (const s of raw) {
    if (s.category?.name !== "Knives" || !s.image || !s.weapon?.name) continue;
    const weapon = KNIFE_NAMES_ES[s.weapon.name] ?? s.weapon.name;
    const pattern = s.pattern?.name ?? null;
    const finishBase = pattern ? (FINISH_NAMES_ES[pattern] ?? pattern) : null;
    const finish = finishBase && s.phase ? `${finishBase} (${s.phase.replace(/^Phase /, "Fase ")})` : finishBase;
    items.push({
      name: weapon,
      finish,
      wears: (s.wears ?? []).map((w) => WEAR_ES[w.name ?? ""] ?? w.name ?? "").filter(Boolean),
      image: s.image,
      // Se busca en español y en inglés.
      q: fold(`${weapon} ${finish ?? ""} ${s.name ?? ""}`),
    });
  }
  skinsCache = { at: Date.now(), items };
  return items;
}

/** Busca cuchillos por nombre (en español o en inglés). Como mucho 24. */
export async function searchKnifeSkins(query: string): Promise<SkinResult[]> {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const items = await loadKnifeSkins();
  return items
    .filter((item) => words.every((w) => item.q.includes(w)))
    .slice(0, 24)
    .map((item) => ({ name: item.name, finish: item.finish, wears: item.wears, image: item.image }));
}
