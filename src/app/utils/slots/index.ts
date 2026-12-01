import { z } from "zod";

import { isMissingTable } from "@/app/utils/products/currency";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

/**
 * Slots (bonos): la lista que se gestiona en el panel para decir de qué bono va
 * una predicción («¿Cuánto paga el bono de Gates of Olympus?»). Tabla `slots`,
 * migración 0049. La imagen se sube desde el panel al almacén propio: no se
 * enlazan imágenes de webs de casinos ni de proveedores.
 */
export type Slot = {
  id: number;
  name: string;
  provider: string;
  imageUrl: string | null;
  isActive: boolean;
};

export class SlotError extends Error {
  code: string;
  status: number;
  constructor(code: string, status: number) {
    super(code);
    this.name = "SlotError";
    this.code = code;
    this.status = status;
  }
}

export const SLOT_MESSAGES: Record<string, string> = {
  NOT_AVAILABLE: "Falta aplicar la migración 0049 en Supabase.",
  DUPLICATE: "Ya hay un slot con ese nombre y ese proveedor.",
  NOT_FOUND: "Ese slot ya no existe.",
  IMAGE_NOT_OURS: "La imagen tiene que subirse desde el panel (no vale el enlace de otra web).",
};

/** Dirección pública del almacén propio: las imágenes de los slots solo pueden estar ahí. */
function storagePrefix(): string {
  return `${(process.env.SUPABASE_URL ?? "").replace(/\/+$/, "")}/storage/v1/object/public/`;
}

export const slotSchema = z.object({
  name: z.string().trim().min(1, "Falta el nombre").max(80),
  provider: z.string().trim().max(60).default(""),
  imageUrl: z
    .string()
    .trim()
    .max(2000)
    .nullish()
    .transform((value) => value || null),
  isActive: z.boolean().default(true),
});
export type SlotInput = z.infer<typeof slotSchema>;

type Row = { id: number; name: string; provider: string; image_url: string | null; is_active: boolean };
const toSlot = (row: Row): Slot => ({
  id: Number(row.id),
  name: row.name,
  provider: row.provider ?? "",
  imageUrl: row.image_url,
  isActive: Boolean(row.is_active),
});

const COLUMNS = "id, name, provider, image_url, is_active";
const now = () => Math.floor(Date.now() / 1000);

function translate(error: { code?: string; message?: string }): never {
  if (isMissingTable(error, "slots")) throw new SlotError("NOT_AVAILABLE", 503);
  if (error.code === "23505") throw new SlotError("DUPLICATE", 409);
  throw error;
}

function checkImage(imageUrl: string | null) {
  if (imageUrl && !imageUrl.startsWith(storagePrefix())) throw new SlotError("IMAGE_NOT_OURS", 400);
}

/** Todos los slots por nombre. `available: false` si falta la migración 0049. */
export async function listSlots(): Promise<{ available: boolean; items: Slot[] }> {
  const { data, error } = await getSupabaseAdmin().from("slots").select(COLUMNS).order("name").limit(2000);
  if (error) {
    if (isMissingTable(error, "slots")) return { available: false, items: [] };
    throw error;
  }
  return { available: true, items: ((data ?? []) as Row[]).map(toSlot) };
}

/**
 * Buscador de slots por nombre (solo los activos), para elegir el bono al abrir
 * una predicción. Sin texto, los primeros por orden alfabético. Sin la
 * migración 0049, ninguno.
 */
export async function searchSlots(query: string, limit = 20): Promise<Slot[]> {
  // Fuera lo que tiene significado en el filtro (comodines y separadores).
  const text = query.replace(/[%_,()\\*]/g, " ").trim().slice(0, 60);
  let request = getSupabaseAdmin().from("slots").select(COLUMNS).eq("is_active", true);
  if (text) request = request.ilike("name", `%${text}%`);
  const { data, error } = await request.order("name").limit(limit);
  if (error) {
    if (isMissingTable(error, "slots")) return [];
    throw error;
  }
  return ((data ?? []) as Row[]).map(toSlot);
}

export async function createSlot(input: SlotInput): Promise<Slot> {
  checkImage(input.imageUrl);
  const { data, error } = await getSupabaseAdmin()
    .from("slots")
    .insert({
      name: input.name,
      provider: input.provider,
      image_url: input.imageUrl,
      is_active: input.isActive,
      created_at: now(),
      updated_at: now(),
    })
    .select(COLUMNS)
    .single();
  if (error) translate(error);
  return toSlot(data as Row);
}

export async function updateSlot(id: number, input: SlotInput): Promise<Slot> {
  checkImage(input.imageUrl);
  const { data, error } = await getSupabaseAdmin()
    .from("slots")
    .update({
      name: input.name,
      provider: input.provider,
      image_url: input.imageUrl,
      is_active: input.isActive,
      updated_at: now(),
    })
    .eq("id", id)
    .select(COLUMNS)
    .maybeSingle();
  if (error) translate(error);
  if (!data) throw new SlotError("NOT_FOUND", 404);
  return toSlot(data as Row);
}

/** Borra el slot. Las predicciones que lo llevaban se quedan sin slot. */
export async function deleteSlot(id: number): Promise<void> {
  const { error } = await getSupabaseAdmin().from("slots").delete().eq("id", id);
  if (error) translate(error);
}
