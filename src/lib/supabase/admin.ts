import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { requireEnv } from "@/lib/env";

/** Esquema de Postgres que expone PostgREST. Supabase solo expone `public` por defecto. */
export const SUPABASE_SCHEMA = process.env.SUPABASE_SCHEMA || "public";

let client: SupabaseClient | null = null;

/**
 * Ninguna llamada a Supabase espera más de esto. Si la base de datos se satura,
 * es mejor fallar rápido que dejar cientos de peticiones colgadas 20 s o más
 * (que además ocupan conexiones y lo empeoran). Si quien llama ya pone su
 * propio límite, vale el más corto de los dos.
 */
export const SUPABASE_TIMEOUT_MS = 15_000;

/** `fetch` que se corta solo a los `ms` milisegundos (o antes, si quien llama lo corta). */
export function fetchWithTimeout(ms: number, base: typeof fetch = (...args) => fetch(...args)): typeof fetch {
  return (input, init = {}) => {
    const timeout = AbortSignal.timeout(ms);
    const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
    return base(input, { ...init, signal });
  };
}

/** Cliente de Supabase con service role sobre el esquema de la BD (`public`). Solo servidor. */
export function getSupabaseAdmin(): SupabaseClient {
  if (!client) {
    client = createClient(
      requireEnv("SUPABASE_URL"),
      requireEnv("SUPABASE_SERVICE_ROLE_KEY"),
      { db: { schema: SUPABASE_SCHEMA }, auth: { persistSession: false }, global: { fetch: fetchWithTimeout(SUPABASE_TIMEOUT_MS) } }
    ) as unknown as SupabaseClient;
  }
  return client;
}
