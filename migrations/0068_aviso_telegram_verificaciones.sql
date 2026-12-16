-- Aviso por Telegram de cada solicitud de verificación nueva, igual que 0067
-- con los premios: las que ya existen quedan como avisadas y las nuevas nacen en
-- false hasta que el cron /api/cron/telegram/premios envía el mensaje.
alter table public.verification_requests add column if not exists telegram_avisado boolean not null default true;
alter table public.verification_requests alter column telegram_avisado set default false;

create index if not exists verification_requests_telegram_pendiente_idx
  on public.verification_requests (id) where telegram_avisado = false;
