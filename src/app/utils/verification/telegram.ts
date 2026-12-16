import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { enviarTelegramPremios, escaparHtml, mensajeVerificacion, VerificacionAviso } from "@/lib/telegram/premios";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

const SELECT = "id, casino, casino_username, user:users(username)";

const aVerificacion = (row: Row): VerificacionAviso => {
  const user = Array.isArray(row.user) ? row.user[0] : row.user;
  return {
    id: row.id,
    usuario: user?.username ?? "",
    casino: row.casino ?? "",
    usuarioCasino: row.casino_username ?? "",
  };
};

/** La migración 0068 aún no está aplicada. */
const faltaColumna = (error: { code?: string; message?: string }) =>
  error.code === "42703" || /telegram_avisado/.test(error.message ?? "");

/**
 * Avisa por Telegram de las solicitudes de verificación nuevas. Igual que con los
 * premios: solo marca lo que se envió bien.
 */
export async function avisarVerificacionesNuevas(limite = 20) {
  if (!process.env.TELEGRAM_PREMIOS_TOKEN || !process.env.TELEGRAM_PREMIOS_CHAT_ID) {
    return { configurado: false, enviados: 0, fallidos: 0 };
  }

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("verification_requests")
    .select(SELECT)
    .eq("telegram_avisado", false)
    .order("id", { ascending: true })
    .limit(limite);

  if (error) {
    if (faltaColumna(error)) return { configurado: true, sinMigracion: true, enviados: 0, fallidos: 0 };
    throw error;
  }

  let enviados = 0;
  let fallidos = 0;
  for (const row of (data ?? []) as Row[]) {
    if (!(await enviarTelegramPremios(mensajeVerificacion(aVerificacion(row))))) {
      fallidos++;
      break;
    }
    const { error: updateError } = await supabase
      .from("verification_requests")
      .update({ telegram_avisado: true })
      .eq("id", row.id);
    if (updateError) throw updateError;
    enviados++;
  }

  return { configurado: true, enviados, fallidos };
}

/** Sección de /pendientes: solicitudes en 'pending', las más antiguas primero. */
export async function textoVerificacionesPendientes(maximo = 15): Promise<string> {
  const { data, error, count } = await getSupabaseAdmin()
    .from("verification_requests")
    .select(SELECT, { count: "exact" })
    .eq("status", "pending")
    .order("id", { ascending: true })
    .limit(maximo);
  if (error) throw error;

  const lista = ((data ?? []) as Row[]).map(aVerificacion);
  const total = count ?? lista.length;
  if (total === 0) return "🛡️ <b>Verificaciones por revisar: 0</b>";

  const lineas = lista.map(
    (v) => `#${v.id} · ${escaparHtml(v.usuario || "(sin usuario)")} · ${escaparHtml(v.casino || "(sin casino)")}`
  );
  const resto = total > lista.length ? [`… y ${total - lista.length} más`] : [];
  return [`🛡️ <b>Verificaciones por revisar: ${total}</b>`, ...lineas, ...resto].join("\n");
}
