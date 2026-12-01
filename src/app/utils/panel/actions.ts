import type { PanelUser } from "@/app/utils/auth";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

/**
 * Registro de lo que se hace desde el panel del directo (tabla
 * `panel_acciones`, migración 0052): quién, con qué rol, qué y cuándo.
 */
export type PanelAction = {
  id: number;
  quien: string;
  rol: "admin" | "mod";
  accion: string;
  datos: Record<string, unknown>;
  /** Segundos Unix. */
  creadoEn: number;
};

/** Apunta una acción. Nunca lanza: la acción ya está hecha y no se deshace por no poder apuntarla. */
export async function logPanelAction(user: PanelUser, accion: string, datos: Record<string, unknown> = {}): Promise<void> {
  try {
    const { error } = await getSupabaseAdmin().rpc("panel_accion_add", {
      p_quien: user.username,
      p_rol: user.role,
      p_accion: accion,
      p_datos: datos,
    });
    if (error) console.error(`[PANEL] no se pudo apuntar la acción ${accion}:`, error.message);
  } catch (error) {
    console.error(`[PANEL] no se pudo apuntar la acción ${accion}:`, error);
  }
}

/** Las últimas acciones, de la más nueva a la más vieja. Sin la migración, ninguna. */
export async function listPanelActions(limit = 20): Promise<PanelAction[]> {
  const { data, error } = await getSupabaseAdmin()
    .from("panel_acciones")
    .select("id, quien, rol, accion, datos, creado_en")
    .order("id", { ascending: false })
    .limit(limit);
  if (error) return [];
  return (data ?? []).map((row) => ({
    id: Number(row.id),
    quien: String(row.quien),
    rol: row.rol === "admin" ? "admin" : "mod",
    accion: String(row.accion),
    datos: (row.datos ?? {}) as Record<string, unknown>,
    creadoEn: Number(row.creado_en),
  }));
}
