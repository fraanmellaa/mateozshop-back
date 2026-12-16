-- Aviso por Telegram de cada premio canjeado o ganado (fila nueva en orders).
-- Los pedidos que ya existen quedan como avisados (default true al añadir la
-- columna) para que no llegue una avalancha; los nuevos nacen en false y el cron
-- /api/cron/telegram/premios los marca cuando el mensaje sale bien.
alter table public.orders add column if not exists telegram_avisado boolean not null default true;
alter table public.orders alter column telegram_avisado set default false;

create index if not exists orders_telegram_pendiente_idx
  on public.orders (id) where telegram_avisado = false;
