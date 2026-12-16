-- 0070 · Verificación del servidor de Discord contra multicuentas y VPN (16 dic 2026).
--
-- Aplicar a mano en el SQL editor de Supabase. Se puede ejecutar más de una vez.
-- No toca datos existentes.
--
-- Al pulsar «Verificarme» en Discord, el bot da un enlace firmado a
-- /api/discord/verificar. Esa página apunta aquí un intento por persona con:
--   · ip_hash: SHA-256 de la IP con una sal secreta (la IP en claro no se guarda).
--   · vpn: si el servicio de IPs la marca como VPN/proxy.
--   · estado: 'ok' (se da el rol), 'revision' (IP repetida con otra cuenta o no se
--     pudo comprobar: decide el staff) o 'rechazada' (VPN).
-- El bot lee las filas nuevas con /api/discord/verificaciones?desde=ID.
-- Las filas de más de 180 días las borra el propio back al escribir.

create table if not exists public.discord_verifications (
  id bigint generated always as identity primary key,
  discord_id text not null,
  role_id text not null,
  ip_hash text not null,
  vpn boolean not null default false,
  estado text not null check (estado in ('ok', 'revision', 'rechazada')),
  motivo text,
  otras_cuentas text[] not null default '{}',
  created_at integer not null
);

create index if not exists discord_verifications_ip_idx on public.discord_verifications (ip_hash, created_at);
create index if not exists discord_verifications_discord_idx on public.discord_verifications (discord_id);

alter table public.discord_verifications enable row level security;
