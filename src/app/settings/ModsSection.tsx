"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { PanelMod } from "@/app/utils/panel/mods";
import { MOD_PASSWORD_MIN } from "@/app/utils/panel/password-rules";

const fmtDate = (seconds: number | null) =>
  seconds
    ? new Date(seconds * 1000).toLocaleString("es-ES", { timeZone: "Europe/Andorra", dateStyle: "short", timeStyle: "short" })
    : "Nunca";

async function send(url: string, method: string, body: unknown) {
  const response = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok) throw new Error(result?.error ?? "Error desconocido");
  return result;
}

/** Mods del panel del directo: solo entran a /directo. */
export default function ModsSection({ available, mods }: { available: boolean; mods: PanelMod[] }) {
  const router = useRouter();
  const [usuario, setUsuario] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  const run = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await action();
      toast.success(done);
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Error");
    } finally {
      setBusy(false);
    }
  };

  const add = () =>
    run(async () => {
      await send("/api/admin/mods", "POST", { usuario, password });
      setUsuario("");
      setPassword("");
    }, "Mod añadido");

  return (
    <section className="mt-10 rounded-md border p-4">
      <h2 className="text-lg font-semibold">Mods del directo</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Un mod entra con su usuario y su contraseña y solo ve las predicciones del directo (/directo): el «¿cuánto paga
        el bono?» y las predicciones con puntos. No puede lanzar lluvias ni cambiar el título, y no ve usuarios,
        pedidos, economía ni ajustes. Al desactivarlo deja de poder entrar al momento. El panel completo solo se entra
        con el usuario de admin.
      </p>

      {!available ? (
        <p className="mt-4 text-sm text-amber-300">Falta aplicar la migración 0052 en Supabase.</p>
      ) : (
        <>
          <div className="mt-4 flex flex-wrap items-end gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="mod-user">Usuario</Label>
              <Input
                id="mod-user"
                className="w-56"
                autoComplete="off"
                value={usuario}
                onChange={(e) => setUsuario(e.target.value.toLowerCase().replace(/[^a-z0-9_.-]/g, "").slice(0, 32))}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="mod-password">Contraseña (mínimo {MOD_PASSWORD_MIN} caracteres)</Label>
              <Input
                id="mod-password"
                className="w-72"
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            <Button disabled={busy || usuario.length < 3 || password.length < MOD_PASSWORD_MIN} onClick={add}>
              Añadir mod
            </Button>
          </div>

          <ul className="mt-5 divide-y rounded-md border">
            {mods.length === 0 && <li className="p-3 text-sm text-muted-foreground">Todavía no hay ningún mod.</li>}
            {mods.map((mod) => (
              <li key={mod.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
                <div>
                  <span className="font-medium">{mod.usuario}</span>
                  <span
                    className={`ml-2 rounded-full px-2 py-0.5 text-xs ${
                      mod.activo ? "bg-green-500/20 text-green-300" : "bg-zinc-500/20 text-zinc-300"
                    }`}
                  >
                    {mod.activo ? "Activo" : "Desactivado"}
                  </span>
                  <span className="block text-xs text-muted-foreground">Último acceso: {fmtDate(mod.ultimoAcceso)}</span>
                </div>
                <Button
                  size="sm"
                  variant={mod.activo ? "destructive" : "outline"}
                  disabled={busy}
                  onClick={() => {
                    if (
                      mod.activo &&
                      !confirm(`¿Desactivar a ${mod.usuario}? Dejará de poder entrar al panel del directo al momento.`)
                    )
                      return;
                    void run(
                      () => send(`/api/admin/mods/${mod.id}`, "PATCH", { activo: !mod.activo }),
                      mod.activo ? "Mod desactivado" : "Mod activado"
                    );
                  }}
                >
                  {mod.activo ? "Desactivar" : "Activar"}
                </Button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
