import { z } from "zod";

import { getSupabaseAdmin } from "@/lib/supabase/admin";

import { MOD_PASSWORD_MAX, MOD_PASSWORD_MIN, hashPassword } from "./password";

/**
 * Mods del panel del directo (tabla `panel_mods`, migración 0052). Los crea y
 * los desactiva el admin en Ajustes. Solo pueden entrar a `/directo`.
 */
export type PanelMod = {
  id: number;
  usuario: string;
  activo: boolean;
  creadoEn: number;
  ultimoAcceso: number | null;
};

export class PanelModError extends Error {
  code: string;
  status: number;
  constructor(code: string, status: number) {
    super(code);
    this.name = "PanelModError";
    this.code = code;
    this.status = status;
  }
}

export const PANEL_MOD_MESSAGES: Record<string, string> = {
  NOT_AVAILABLE: "Falta aplicar la migración 0052 en Supabase.",
  DUPLICATE: "Ya hay un mod con ese usuario.",
  RESERVED: "Ese usuario no se puede usar.",
  NOT_FOUND: "Ese mod ya no existe.",
};

export const modSchema = z.object({
  usuario: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9_.-]{3,32}$/, "El usuario lleva de 3 a 32 letras, números, puntos o guiones, sin espacios"),
  password: z
    .string()
    .min(MOD_PASSWORD_MIN, `La contraseña tiene que tener al menos ${MOD_PASSWORD_MIN} caracteres`)
    .max(MOD_PASSWORD_MAX),
});

const isMissing = (error: { code?: string; message?: string } | null) =>
  Boolean(error) &&
  (error?.code === "PGRST205" || error?.code === "42P01" || /could not find the table/i.test(String(error?.message || "")));

type Row = { id: number; usuario: string; activo: boolean; creado_en: number; ultimo_acceso: number | null };
const toMod = (row: Row): PanelMod => ({
  id: Number(row.id),
  usuario: row.usuario,
  activo: Boolean(row.activo),
  creadoEn: Number(row.creado_en),
  ultimoAcceso: row.ultimo_acceso === null ? null : Number(row.ultimo_acceso),
});

const COLUMNS = "id, usuario, activo, creado_en, ultimo_acceso";
const now = () => Math.floor(Date.now() / 1000);

/** Todos los mods. `available: false` si falta la migración 0052. El hash nunca sale de aquí. */
export async function listMods(): Promise<{ available: boolean; items: PanelMod[] }> {
  const { data, error } = await getSupabaseAdmin().from("panel_mods").select(COLUMNS).order("usuario").limit(200);
  if (error) {
    if (isMissing(error)) return { available: false, items: [] };
    throw error;
  }
  return { available: true, items: ((data ?? []) as Row[]).map(toMod) };
}

export async function createMod(input: z.infer<typeof modSchema>): Promise<PanelMod> {
  // El usuario del admin no puede ser también el de un mod.
  if (input.usuario === (process.env.USER_NAME_ADMIN ?? "").trim().toLowerCase()) {
    throw new PanelModError("RESERVED", 409);
  }
  const { data, error } = await getSupabaseAdmin()
    .from("panel_mods")
    .insert({ usuario: input.usuario, password_hash: await hashPassword(input.password), creado_en: now() })
    .select(COLUMNS)
    .single();
  if (error) {
    if (isMissing(error)) throw new PanelModError("NOT_AVAILABLE", 503);
    if (error.code === "23505") throw new PanelModError("DUPLICATE", 409);
    throw error;
  }
  return toMod(data as Row);
}

/** Activa o desactiva a un mod. Desactivado, su sesión deja de valer en la siguiente petición. */
export async function setModActive(id: number, activo: boolean): Promise<PanelMod> {
  const { data, error } = await getSupabaseAdmin()
    .from("panel_mods")
    .update({ activo })
    .eq("id", id)
    .select(COLUMNS)
    .maybeSingle();
  if (error) {
    if (isMissing(error)) throw new PanelModError("NOT_AVAILABLE", 503);
    throw error;
  }
  if (!data) throw new PanelModError("NOT_FOUND", 404);
  return toMod(data as Row);
}

/** El mod con su hash, para el login. null si no existe (o falta la migración). */
export async function findModForLogin(
  usuario: string
): Promise<{ id: number; usuario: string; passwordHash: string; activo: boolean } | null> {
  const { data, error } = await getSupabaseAdmin()
    .from("panel_mods")
    .select("id, usuario, password_hash, activo")
    .eq("usuario", usuario)
    .limit(1);
  if (error) {
    if (isMissing(error)) return null;
    throw error;
  }
  const row = data?.[0];
  return row
    ? { id: Number(row.id), usuario: row.usuario, passwordHash: row.password_hash, activo: Boolean(row.activo) }
    : null;
}

export async function touchModLogin(id: number): Promise<void> {
  const { error } = await getSupabaseAdmin().from("panel_mods").update({ ultimo_acceso: now() }).eq("id", id);
  if (error) console.error("[PANEL] no se pudo apuntar el acceso del mod:", error.message);
}

/**
 * ¿Sigue activo este mod? Se pregunta en CADA petición del panel del directo,
 * no solo al entrar: así desactivarlo le corta la sesión al momento. Ante
 * cualquier duda (fila borrada, otro usuario, error, migración sin aplicar) la
 * respuesta es no.
 */
export async function isModActive(id: number, usuario: string): Promise<boolean> {
  try {
    const { data, error } = await getSupabaseAdmin().from("panel_mods").select("usuario, activo").eq("id", id).limit(1);
    if (error) return false;
    const row = data?.[0];
    return Boolean(row && row.activo === true && row.usuario === usuario);
  } catch {
    return false;
  }
}
