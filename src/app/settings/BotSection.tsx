"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import type { BotStatus } from "@/app/utils/chat/botAccount";

const NAMES: Record<BotStatus["plataforma"], string> = { kick: "Kick", twitch: "Twitch" };

/**
 * Bot del chat: la cuenta (mateozshop) que escribe en Kick y en Twitch. Se
 * conecta una vez con cada botón, con la sesión de esa cuenta iniciada en la
 * plataforma (no la del canal). Aquí nunca se enseña ningún token.
 */
export default function BotSection({
  available,
  bots,
  message,
}: {
  available: boolean;
  bots: BotStatus[];
  /** Aviso de vuelta del OAuth, si lo hay. */
  message: { ok: boolean; text: string } | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  const disconnect = async (bot: BotStatus) => {
    if (busy) return;
    if (
      !confirm(
        `¿Desconectar el bot de ${NAMES[bot.plataforma]}? Se borra su permiso y dejará de escribir en ese chat hasta que lo vuelvas a conectar.`
      )
    )
      return;
    setBusy(true);
    try {
      const response = await fetch(`/api/admin/chat-bot/${bot.plataforma}`, { method: "DELETE" });
      if (!response.ok) throw new Error("No se ha podido desconectar");
      toast.success(`${NAMES[bot.plataforma]} desconectado`);
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mt-10 rounded-md border p-4">
      <h2 className="text-lg font-semibold">Bot del chat</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        La cuenta que escribe en el chat (mateozshop): avisa cuando se abre, se cierra y se resuelve una predicción,
        anuncia las lluvias y contesta a los comandos. Antes de pulsar «Conectar», inicia sesión en Kick o en Twitch con
        la cuenta del bot, no con la del canal, y hazla moderadora del canal. Solo escribe en la plataforma que está en
        directo.
      </p>

      {message && (
        <p className={`mt-3 text-sm ${message.ok ? "text-green-300" : "text-amber-300"}`} role="status">
          {message.text}
        </p>
      )}

      {!available ? (
        <p className="mt-4 text-sm text-amber-300">Falta aplicar la migración 0053 en Supabase.</p>
      ) : (
        <ul className="mt-4 divide-y rounded-md border">
          {bots.map((bot) => {
            const name = NAMES[bot.plataforma];
            return (
              <li key={bot.plataforma} className="flex flex-wrap items-center justify-between gap-3 p-3">
                <div className="min-w-0">
                  <span className="font-medium">{name}</span>
                  <span
                    className={`ml-2 rounded-full px-2 py-0.5 text-xs ${
                      bot.conectado ? "bg-green-500/20 text-green-300" : "bg-zinc-500/20 text-zinc-300"
                    }`}
                  >
                    {bot.conectado ? `Conectado como ${bot.nombre ?? "?"}` : bot.desconectado ? `${name} desconectado` : "Sin conectar"}
                  </span>
                  {bot.desconectado && (
                    <span className="block text-xs text-amber-300">
                      El permiso ha caducado y no se ha podido renovar: vuelve a conectar la cuenta.
                    </span>
                  )}
                  {bot.conectado && bot.esElCanal && (
                    <span className="block text-xs text-amber-300">
                      Esta es la cuenta del canal, no una cuenta aparte: los mensajes saldrán con su nombre.
                    </span>
                  )}
                  {bot.faltan.length > 0 && (
                    <span className="block text-xs text-amber-300">Faltan variables de entorno: {bot.faltan.join(", ")}</span>
                  )}
                  {bot.redirectUri && (
                    <span className="block break-all text-xs text-muted-foreground">
                      URL de vuelta que hay que dar de alta en la app de {name}: {bot.redirectUri}
                    </span>
                  )}
                </div>
                <div className="flex gap-2">
                  {bot.faltan.length === 0 && (
                    <Button asChild size="sm" variant={bot.conectado ? "outline" : "default"}>
                      {/* Navegación completa: redirige al OAuth de la plataforma. */}
                      <a href={`/api/admin/chat-bot/connect/${bot.plataforma}`}>
                        {bot.conectado || bot.desconectado ? "Volver a conectar" : `Conectar ${name}`}
                      </a>
                    </Button>
                  )}
                  {(bot.conectado || bot.desconectado) && (
                    <Button size="sm" variant="destructive" disabled={busy} onClick={() => disconnect(bot)}>
                      Desconectar
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
