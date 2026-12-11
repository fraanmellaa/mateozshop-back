import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { listChatInbox } from "../verification/chat";

/**
 * Lo que espera al equipo en el Inicio del panel: solo lecturas con recuento.
 * Cada cifra va por su lado: si una falla se enseña «—» y las demás siguen.
 */
export type HomeCounts = {
  verifications: number | null;
  supportUnread: number | null;
  ordersToReview: number | null;
  deliveries: number | null;
};

async function count(run: () => PromiseLike<{ count: number | null; error: unknown }>): Promise<number | null> {
  try {
    const { count: n, error } = await run();
    if (error) throw error;
    return n ?? 0;
  } catch (error) {
    console.error("[HOME] No se pudo contar:", error);
    return null;
  }
}

export async function getHomeCounts(): Promise<HomeCounts> {
  const db = getSupabaseAdmin();
  const [verifications, ordersToReview, deliveries, supportUnread] = await Promise.all([
    count(() => db.from("verification_requests").select("id", { count: "exact", head: true }).eq("status", "pending")),
    // Igual que la pestaña «Pendientes de revisar o comprobar» de Pedidos.
    count(() =>
      db
        .from("orders")
        .select("id", { count: "exact", head: true })
        .eq("needs_review", true)
        .is("reviewed_at", null)
        .neq("status", 2)
    ),
    // Igual que «Entregas pendientes»: pendiente y sin revisión a medias.
    count(() =>
      db
        .from("orders")
        .select("id", { count: "exact", head: true })
        .eq("status", 0)
        .or("needs_review.eq.false,needs_review.is.null,reviewed_at.not.is.null")
    ),
    listChatInbox("open")
      .then((inbox) => (inbox.available ? inbox.items.filter((c) => c.unread > 0).length : null))
      .catch((error) => {
        console.error("[HOME] No se pudo leer el soporte:", error);
        return null;
      }),
  ]);
  return { verifications, supportUnread, ordersToReview, deliveries };
}
