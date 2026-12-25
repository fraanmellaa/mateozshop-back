import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { hashSeed, newServerSeed, uniformAt } from "@/app/utils/fair";
import { sendWinnerNotificationEmail } from "@/app/utils/email";
import { publishUserNotification } from "@/app/utils/realtime";
import { isMissingFunction } from "@/app/utils/products/currency";
import { fetchAllRows } from "./fetchAll";

type EntryRow = {
  id: number;
  user_id: number;
  user:
    | {
        discord_id: string | null;
        email: string | null;
        username: string | null;
        image: string | null;
        kick_id: string | null;
        is_banned: boolean | null;
      }
    | null;
};

async function bestEffort(label: string, fn: () => Promise<unknown>) {
  try {
    await fn();
  } catch (error) {
    console.error(`[giveaways] ${label} failed:`, error);
  }
}

/**
 * Índice ganador verificable: floor(uniformAt(draw_seed, String(id), 0, 0) * N).
 * Cualquiera puede recalcularlo con el draw_seed revelado (su hash se publicó
 * al crear el sorteo) y la lista ordenada de entradas.
 */
export const winnerIndex = (drawSeed: string, giveawayId: number, n: number) =>
  Math.min(n - 1, Math.floor(uniformAt(drawSeed, String(giveawayId), 0, 0) * n));

/**
 * Sortea un sorteo terminado (o, con `force`, uno aún abierto: se cierra a la
 * venta primero). Es idempotente: el `update` que lo cierra solo se aplica si
 * sigue abierto y sin ganador, y solo quien lo consigue notifica.
 */
export const performGiveawayLottery = async (giveawayId: number, options: { force?: boolean } = {}) => {
  const supabase = getSupabaseAdmin();

  try {
    const now = Math.floor(Date.now() / 1000);

    const { data: giveawayRows, error: giveawayError } = await supabase
      .from("giveaways")
      .select(
        "id, title, image, start_at, end_at, winner, is_closed, sendable, codes, used_codes, comments, draw_seed"
      )
      .eq("id", giveawayId)
      .limit(1);

    if (giveawayError) throw giveawayError;

    const giveaway = giveawayRows?.[0];
    if (!giveaway) {
      throw new Error(`Sorteo con ID ${giveawayId} no encontrado`);
    }

    if (giveaway.is_closed) {
      throw new Error(`El sorteo ${giveawayId} ya está cerrado`);
    }

    if (giveaway.winner) {
      throw new Error(`El sorteo ${giveawayId} ya tiene un ganador`);
    }

    if (giveaway.end_at > now) {
      if (!options.force) {
        throw new Error(`El sorteo ${giveawayId} todavía no ha terminado`);
      }
      // Cierre anticipado: se corta la venta ANTES de leer las entradas.
      // buy_giveaway_ticket bloquea la fila del sorteo, así que ningún ticket
      // pagado puede quedar fuera de la lista que se lee después.
      const { data: cutRows, error: cutError } = await supabase
        .from("giveaways")
        .update({ end_at: now, start_at: Math.min(giveaway.start_at, now) })
        .eq("id", giveawayId)
        .is("winner", null)
        .eq("is_closed", false)
        .select("id");
      if (cutError) throw cutError;
      if (!cutRows?.length) throw new Error(`El sorteo ${giveawayId} ya ha sido procesado`);
    } else {
      // Ya terminado: una compra que empezó justo antes del final puede seguir
      // en curso con la fila bloqueada. Esta escritura (no cambia nada) espera a
      // que termine, así sus tickets entran en la lista que se lee después.
      const { error: waitError } = await supabase
        .from("giveaways")
        .update({ end_at: giveaway.end_at })
        .eq("id", giveawayId);
      if (waitError) throw waitError;
    }

    const entries = await fetchAllRows<EntryRow>((from, to) =>
      supabase
        .from("giveaways_entries")
        .select(
          "id, user_id, user:users!giveaways_entries_user_id_users_id_fk(discord_id, email, username, image, kick_id, is_banned)"
        )
        .eq("giveaway_id", giveawayId)
        .order("id", { ascending: true })
        .range(from, to) as unknown as PromiseLike<{ data: EntryRow[] | null; error: unknown }>
    );

    const normalizedEntries = entries.map((entry) => {
      const user = Array.isArray(entry.user) ? entry.user[0] : entry.user;
      return {
        entryId: entry.id,
        userId: entry.user_id,
        discordId: (user?.discord_id ?? null) as string | null,
        email: (user?.email ?? null) as string | null,
        username: (user?.username ?? null) as string | null,
        image: (user?.image ?? null) as string | null,
        kickId: (user?.kick_id ?? null) as string | null,
        isBanned: !user || Boolean(user.is_banned),
      };
    });

    // Los tickets de usuarios baneados no entran en el sorteo. La lista queda
    // ordenada por id de entrada y se registra (draw_log) junto con las excluidas.
    const eligibleEntries = normalizedEntries.filter((entry) => !entry.isBanned);
    const excludedEntryIds = normalizedEntries.filter((entry) => entry.isBanned).map((e) => e.entryId);

    if (eligibleEntries.length === 0) {
      const { data: closedRows, error: closeError } = await supabase
        .from("giveaways")
        .update({ is_closed: true })
        .eq("id", giveawayId)
        .is("winner", null)
        .eq("is_closed", false)
        .select("id");

      if (closeError) throw closeError;
      if (!closedRows?.length) {
        throw new Error(`El sorteo ${giveawayId} ya ha sido procesado`);
      }

      return {
        success: true,
        giveawayId,
        winner: null,
        closedWithoutWinner: true,
        notifiedParticipants: 0,
        totalParticipants: 0,
      };
    }

    // Una fila = un ticket: elegir una fila pondera por tickets. La semilla se
    // fijó al crear el sorteo (su hash es público); si un sorteo antiguo no la
    // tiene, se genera ahora.
    const drawSeed: string = giveaway.draw_seed || newServerSeed();
    const index = winnerIndex(drawSeed, giveawayId, eligibleEntries.length);
    const winner = eligibleEntries[index];

    const codes: string[] = giveaway.codes || [];
    const usedCodes: string[] = giveaway.used_codes || [];
    const code = giveaway.sendable && codes.length > 0 ? codes[0] : null;

    const { data: claimedRows, error: winnerUpdateError } = await supabase
      .from("giveaways")
      .update({
        winner: winner.userId,
        is_closed: true,
        drawn_at: now,
        draw_seed: drawSeed,
        draw_seed_hash: hashSeed(drawSeed),
        draw_log: {
          n: eligibleEntries.length,
          index,
          winner_entry_id: winner.entryId,
          entry_ids: eligibleEntries.map((e) => e.entryId),
          excluded_entry_ids: excludedEntryIds,
        },
        ...(code ? { codes: codes.slice(1), used_codes: [...usedCodes, code] } : {}),
      })
      .eq("id", giveawayId)
      .is("winner", null)
      .eq("is_closed", false)
      .select("id");

    if (winnerUpdateError) throw winnerUpdateError;
    if (!claimedRows?.length) {
      // Otro proceso lo ha sorteado a la vez: no se notifica nada.
      throw new Error(`El sorteo ${giveawayId} ya ha sido procesado`);
    }

    // El ganador ya está fijado: lo que sigue no puede hacer fallar el sorteo.
    const uniqueParticipants = Array.from(
      new Map(normalizedEntries.map((entry) => [entry.userId, entry])).values()
    );

    let emailSent = false;
    if (winner.email) {
      await bestEffort(`email winner ${giveawayId}`, async () => {
        emailSent = await sendWinnerNotificationEmail({
          to: winner.email as string,
          subject: `Has ganado el sorteo ${giveaway.title}`,
          title: "Has ganado un sorteo",
          intro: `Enhorabuena, has sido seleccionado como ganador de "${giveaway.title}".`,
          details: [`Sorteo: ${giveaway.title}`, ...(code ? [`Código: ${code}`] : [])],
          ctaLabel: "Ver sorteo",
          ctaUrl: `${process.env.NEXT_PUBLIC_APP_URL || process.env.APP_URL || "https://mateoz.com"}/sorteos/${giveawayId}`,
        });
      });
    }

    if (code || !emailSent) {
      // Queda anotado en los comentarios internos para que el admin pueda
      // reenviar el premio si el email no llegó.
      const message = [
        code ? `Código entregado al ganador: ${code}.` : null,
        emailSent
          ? "Email enviado al ganador."
          : "No se pudo enviar el email al ganador: hay que avisarle a mano.",
      ]
        .filter(Boolean)
        .join(" ");

      // Migración 0072: se añade en una sola sentencia, así un comentario del
      // admin escrito mientras se enviaba el email no se pierde.
      const note = { created_at: now, message };
      let { error: commentError } = await supabase.rpc("giveaway_add_comment", {
        p_id: giveawayId,
        p_comment: note,
      });
      if (commentError && isMissingFunction(commentError, "giveaway_add_comment")) {
        // Sin la 0072 todavía: se releen los comentarios justo antes de escribir
        // (los leídos al principio pueden haberse quedado viejos).
        const { data: freshRows, error: freshError } = await supabase
          .from("giveaways")
          .select("comments")
          .eq("id", giveawayId)
          .limit(1);
        const currentComments = freshError ? giveaway.comments : freshRows?.[0]?.comments;
        ({ error: commentError } = await supabase
          .from("giveaways")
          .update({
            comments: [...(Array.isArray(currentComments) ? currentComments : []), note],
          })
          .eq("id", giveawayId));
      }
      if (commentError) {
        console.error(`[giveaways] ${giveawayId}: could not store delivery note`, commentError);
      }
    }

    for (const participant of uniqueParticipants) {
      if (!participant.discordId || participant.isBanned) continue;
      const discordId = participant.discordId;

      if (participant.userId === winner.userId) {
        await bestEffort(`notify winner ${giveawayId}`, () =>
          publishUserNotification({
            discordId,
            type: "giveaway_won",
            title: "Has ganado el sorteo",
            body: `Enhorabuena, has ganado "${giveaway.title}".`,
            giveawayId,
            giveawayTitle: giveaway.title,
            giveawayImage: giveaway.image,
            targetUrl: `/sorteos/${giveawayId}`,
          })
        );
        continue;
      }

      await bestEffort(`notify participant ${giveawayId}`, () =>
        publishUserNotification({
          discordId,
          type: "giveaway_finished",
          title: "Sorteo finalizado",
          body: `El sorteo "${giveaway.title}" ha terminado.`,
          giveawayId,
          giveawayTitle: giveaway.title,
          giveawayImage: giveaway.image,
          targetUrl: "/mi-cuenta/sorteos",
        })
      );
    }

    return {
      success: true,
      giveawayId,
      winner: {
        id: winner.userId,
        username: winner.username,
        image: winner.image,
        kickId: winner.kickId,
      },
      notifiedParticipants: uniqueParticipants.length,
      totalParticipants: eligibleEntries.length,
      draw: { index, n: eligibleEntries.length },
    };
  } catch (error) {
    console.error(`Error al realizar sorteo ${giveawayId}:`, error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Error desconocido",
      giveawayId,
    };
  }
};

export const processFinishedGiveaways = async () => {
  const now = Math.floor(Date.now() / 1000);

  const { data: finishedGiveaways, error } = await getSupabaseAdmin()
    .from("giveaways")
    .select("id")
    .lte("end_at", now)
    .is("winner", null)
    .eq("is_closed", false);

  if (error) throw error;

  const results = [];
  for (const giveaway of finishedGiveaways || []) {
    results.push(await performGiveawayLottery(giveaway.id));
  }

  return results;
};
