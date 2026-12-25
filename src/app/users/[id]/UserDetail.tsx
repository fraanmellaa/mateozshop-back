"use client";

import { User } from "@/app/utils/users/types";
import { Button } from "@/components/ui/button";
import {
  ArrowLeft,
  User as UserIcon,
  Mail,
  Calendar,
  Trophy,
  CreditCard,
  Unlink,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useRouter } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import type { SharedIp } from "@/app/utils/orders/duplicates";

interface UserDetailProps {
  user: User;
  /** IPs que también ha usado otra cuenta (aviso de multicuentas). */
  sharedIps?: SharedIp[];
  /** Minutos de directo vistos en total (null si no se han podido leer). */
  watched?: number | null;
}

export default function UserDetail({ user, sharedIps = [], watched = null }: UserDetailProps) {
  const router = useRouter();
  const userDate = new Date(user.created_at);
  const formatSeconds = (ts: number | null) =>
    ts ? new Date(ts * 1000).toLocaleString("es-ES", { timeZone: "Europe/Madrid" }) : "—";
  const isBanned = Boolean(user.is_banned);
  const [isUnlinking, setIsUnlinking] = useState(false);
  const [isUnlinkingTwitch, setIsUnlinkingTwitch] = useState(false);

  const handleUnlinkKick = async () => {
    if (
      !window.confirm(
        `¿Desvincular la cuenta de Kick de ${user.username}? Tendrá que volver a vincularla para canjear.`
      )
    ) {
      return;
    }

    setIsUnlinking(true);
    try {
      const response = await fetch(`/api/admin/users/${user.id}/kick`, {
        method: "DELETE",
      });

      if (!response.ok) {
        throw new Error("UNLINK_KICK_FAILED");
      }

      toast.success("Cuenta de Kick desvinculada");
      router.refresh();
    } catch (error) {
      console.error("Error unlinking Kick account:", error);
      toast.error("No se ha podido desvincular la cuenta de Kick");
    } finally {
      setIsUnlinking(false);
    }
  };

  const handleUnlinkTwitch = async () => {
    if (
      !window.confirm(
        `¿Desvincular la cuenta de Twitch de ${user.username}? Tendrá que volver a vincularla para canjear con Twitch.`
      )
    ) {
      return;
    }

    setIsUnlinkingTwitch(true);
    try {
      const response = await fetch(`/api/admin/users/${user.id}/twitch`, {
        method: "DELETE",
      });

      if (!response.ok) {
        throw new Error("UNLINK_TWITCH_FAILED");
      }

      toast.success("Cuenta de Twitch desvinculada");
      router.refresh();
    } catch (error) {
      console.error("Error unlinking Twitch account:", error);
      toast.error("No se ha podido desvincular la cuenta de Twitch");
    } finally {
      setIsUnlinkingTwitch(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      {/* Header con botón de regreso */}
      <div className="flex items-center justify-between mt-4">
        <Button
          variant="outline"
          onClick={() => router.back()}
          className="flex items-center gap-2"
        >
          <ArrowLeft className="h-4 w-4" />
          Volver
        </Button>
      </div>

      {/* Información principal del usuario */}
      <div className="bg-card rounded-lg border border-border shadow-sm p-6">
        <div className="flex items-center gap-6">
          <Image
            src={user.image}
            alt={user.username}
            width={120}
            height={120}
            className="rounded-full"
          />
          <div className="flex-1">
            <h1 className="text-3xl font-bold text-foreground mb-2">
              {user.username}
            </h1>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="flex items-center gap-2">
                <Mail className="h-4 w-4 text-muted-foreground" />
                <span className="text-foreground">{user.email}</span>
              </div>
              <div className="flex items-center gap-2">
                <Calendar className="h-4 w-4 text-muted-foreground" />
                <span className="text-foreground">
                  Registro: {userDate.toLocaleDateString("es-ES", { timeZone: "Europe/Madrid" })}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Información de cuentas */}
      <div className="bg-card rounded-lg border border-border shadow-sm p-6">
        <div className="flex items-center gap-2 mb-4">
          <UserIcon className="h-5 w-5 text-muted-foreground" />
          <h2 className="text-lg font-semibold text-foreground">
            Cuentas vinculadas
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div>
            <label className="text-sm font-medium text-muted-foreground">
              Discord ID
            </label>
            <p className="text-lg font-mono text-foreground">
              {user.discord_id}
            </p>
          </div>
          <div>
            <label className="text-sm font-medium text-muted-foreground">
              Kick ID
            </label>
            <p className="text-lg font-mono text-foreground">
              {user.kick_id || "No vinculado"}
            </p>
          </div>
          <div>
            <label className="text-sm font-medium text-muted-foreground">
              Usuario de Kick
            </label>
            <p className="text-lg font-mono text-foreground">
              {user.kick_username || "No vinculado"}
            </p>
          </div>
          <div>
            <label className="text-sm font-medium text-muted-foreground">
              Kick vinculado el
            </label>
            <p className="text-lg text-foreground">{formatSeconds(user.kick_linked_at)}</p>
          </div>
          <div>
            <label className="text-sm font-medium text-muted-foreground">
              Twitch ID
            </label>
            <p className="text-lg font-mono text-foreground">
              {user.twitch_id || "No vinculado"}
            </p>
          </div>
          <div>
            <label className="text-sm font-medium text-muted-foreground">
              Usuario de Twitch
            </label>
            <p className="text-lg font-mono text-foreground">
              {user.twitch_username || "No vinculado"}
            </p>
          </div>
          <div>
            <label className="text-sm font-medium text-muted-foreground">
              Twitch vinculado el
            </label>
            <p className="text-lg text-foreground">{formatSeconds(user.twitch_linked_at)}</p>
          </div>
          <div>
            <label className="text-sm font-medium text-muted-foreground">
              Cuenta de Twitch creada el
            </label>
            <p className="text-lg text-foreground">{formatSeconds(user.twitch_created_at)}</p>
          </div>
          <div>
            <label className="text-sm font-medium text-muted-foreground">
              Mayor de 18 confirmado
            </label>
            <p className="text-lg text-foreground">{formatSeconds(user.adult_confirmed_at)}</p>
          </div>
          <div>
            <label className="text-sm font-medium text-muted-foreground">
              Términos aceptados
            </label>
            <p className="text-lg text-foreground">{formatSeconds(user.terms_accepted_at)}</p>
          </div>
          <div>
            <label className="text-sm font-medium text-muted-foreground">
              ID de usuario
            </label>
            <p className="text-lg font-mono text-foreground">#{user.id}</p>
          </div>
        </div>
      </div>

      {/* Estadísticas de puntos */}
      <div className="bg-card rounded-lg border border-border shadow-sm p-6">
        <div className="flex items-center gap-2 mb-4">
          <Trophy className="h-5 w-5 text-muted-foreground" />
          <h2 className="text-lg font-semibold text-foreground">
            Puntos
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="text-center p-4 bg-blue-500/20 rounded-lg">
            <CreditCard className="h-8 w-8 text-blue-400 mx-auto mb-2" />
            <p className="text-sm font-medium text-muted-foreground">
              Ganados en total
            </p>
            <p className="text-2xl font-bold text-blue-400">
              {user.total_points}
            </p>
          </div>
          <div className="text-center p-4 bg-red-500/20 rounded-lg">
            <CreditCard className="h-8 w-8 text-red-400 mx-auto mb-2" />
            <p className="text-sm font-medium text-muted-foreground">
              Gastados
            </p>
            <p className="text-2xl font-bold text-red-400">
              {user.used_points}
            </p>
          </div>
          <div className="text-center p-4 bg-green-500/20 rounded-lg">
            <CreditCard className="h-8 w-8 text-green-400 mx-auto mb-2" />
            <p className="text-sm font-medium text-muted-foreground">
              Disponibles
            </p>
            <p className="text-2xl font-bold text-green-400">
              {user.actual_points}
            </p>
          </div>
        </div>
      </div>

      {/* Multicuentas: minutos vistos e IP compartida */}
      <div className="bg-card rounded-lg border border-border shadow-sm p-6">
        <h2 className="text-lg font-semibold text-foreground mb-2">Multicuentas</h2>
        <p className="text-sm text-muted-foreground">
          Minutos de directo vistos en total:{" "}
          <span className="font-medium text-foreground">{watched === null ? "—" : watched.toLocaleString("es-ES")}</span>
        </p>
        {sharedIps.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">Ninguna otra cuenta ha usado sus IPs.</p>
        ) : (
          <div className="mt-3 space-y-2">
            <p className="text-sm font-medium text-amber-500">
              IP compartida con otras cuentas (puede ser la misma casa o una red móvil)
            </p>
            {sharedIps.map((s) => (
              <div key={s.ip} className="text-sm">
                <span className="font-mono">{s.ip}</span>
                <span className="text-muted-foreground"> · última vez {formatSeconds(s.lastSeen)} · </span>
                {s.users.map((u, i) => (
                  <span key={u.id}>
                    {i > 0 && ", "}
                    <Link className="underline" href={`/users/${u.id}`}>
                      {u.username}
                    </Link>
                  </span>
                ))}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Acciones rápidas */}
      <div className="bg-card rounded-lg border border-border shadow-sm p-6">
        <h2 className="text-lg font-semibold text-foreground mb-4">
          Acciones
        </h2>
        <div className="flex flex-wrap gap-3">
          <Button
            variant="outline"
            onClick={() =>
              router.push(`/orders?user=${encodeURIComponent(user.username)}`)
            }
            className="flex items-center gap-2"
          >
            <CreditCard className="h-4 w-4" />
            Ver pedidos
          </Button>
          <Button
            variant="outline"
            onClick={() => router.push(`/giveaways`)}
            className="flex items-center gap-2"
          >
            <Trophy className="h-4 w-4" />
            Ver sorteos
          </Button>
          {user.kick_id && (
            <Button
              variant="destructive"
              onClick={handleUnlinkKick}
              disabled={isUnlinking}
              className="flex items-center gap-2"
            >
              <Unlink className="h-4 w-4" />
              {isUnlinking ? "Desvinculando..." : "Desvincular Kick"}
            </Button>
          )}
          {user.twitch_id && (
            <Button
              variant="destructive"
              onClick={handleUnlinkTwitch}
              disabled={isUnlinkingTwitch}
              className="flex items-center gap-2"
            >
              <Unlink className="h-4 w-4" />
              {isUnlinkingTwitch ? "Desvinculando..." : "Desvincular Twitch"}
            </Button>
          )}
        </div>
      </div>

      {/* Información adicional */}
      <div className="bg-card rounded-lg border border-border shadow-sm p-6">
        <h2 className="text-lg font-semibold text-foreground mb-4">
          Más datos
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="text-sm font-medium text-muted-foreground">
              Fecha de registro
            </label>
            <p className="text-lg text-foreground">
              {userDate.toLocaleDateString("es-ES", {
                year: "numeric",
                month: "long",
                day: "numeric",
                hour: "2-digit",
                minute: "2-digit",
                timeZone: "Europe/Madrid",
              })}
            </p>
          </div>
          <div>
            <label className="text-sm font-medium text-muted-foreground">
              Estado de la cuenta
            </label>
            <span
              className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${
                isBanned
                  ? "bg-red-500/20 text-red-300"
                  : "bg-green-500/20 text-green-300"
              }`}
            >
              {isBanned ? "Baneada" : "Activa"}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
