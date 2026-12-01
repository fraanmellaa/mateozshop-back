-- 0054 · Puntos por minuto: un mensaje activa y se cobra mientras sigues en el directo (1 dic 2026).
--
-- Aplicar a mano en el SQL editor de Supabase, DESPUÉS de la 0048. Se puede
-- ejecutar más de una vez. No borra ni cambia datos.
--
-- Qué cambia: hasta ahora cobraba el minuto quien había escrito en el chat en
-- los últimos 15 minutos. Desde ahora:
--
--  1. Activación. El primer mensaje en el chat durante un directo activa los
--     puntos de ESE directo. Al empezar otro directo hay que volver a escribir.
--  2. Seguir cobrando sin escribir, mientras se detecte que sigue en el directo
--     por cualquiera de estas vías:
--       · Extensión (Kick y Twitch): manda un latido cada 60 s si la pestaña del
--         canal está visible y el vídeo se está reproduciendo.
--       · Twitch sin extensión: sale en la lista de conectados al chat, que el
--         servidor consulta cada minuto.
--       · Kick sin extensión: cada mensaje da 60 minutos; escribir otra vez los
--         renueva. (En Twitch vale lo mismo mientras no se pueda leer la lista
--         de conectados.)
--  3. Con varias vías a la vez se paga una sola vez por minuto (el minuto ya
--     era único por usuario).
--
-- Con la misma regla cobran los puntos VIP por minuto y las lluvias: una lluvia
-- la recibe quien está sumando puntos en ese momento, no quien escribió en los
-- 10 minutos anteriores.
--
-- No cambia: los minutos para la caja diaria (15) y para la racha (20), que se
-- siguen contando sobre los minutos cobrados.
--
-- Las tres funciones de reparto conservan sus parámetros (los de la ventana de
-- chat ya no se usan), así que el back publicado sigue llamándolas igual.

SET search_path TO public;

-- ═════════════════════ tablas ═════════════════════

CREATE TABLE IF NOT EXISTS watch_presence (
  user_id integer PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  run_start integer NOT NULL,          -- directo en el que escribió su primer mensaje (ver economy_stream_run_start)
  activated_at integer NOT NULL,
  chat_at integer,                     -- último mensaje en el chat
  chat_platform text,                  -- 'kick' | 'twitch'
  heartbeat_at integer,                -- último latido válido de la extensión
  heartbeat_platform text,
  twitch_seen_at integer               -- última vez que salió en la lista de conectados de Twitch
);
ALTER TABLE watch_presence ENABLE ROW LEVEL SECURITY;

-- Una sola fila: cuándo se pudo leer por última vez la lista de conectados de Twitch.
CREATE TABLE IF NOT EXISTS watch_presence_state (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  twitch_ok_at integer NOT NULL DEFAULT 0
);
ALTER TABLE watch_presence_state ENABLE ROW LEVEL SECURITY;

-- ═════════════════════ el directo en curso ═════════════════════

-- Cuándo empezó el directo en curso (segundos Unix), o NULL si no hay directo.
-- Si Kick o Twitch cortan y vuelven en menos de `p_gap` segundos, sigue siendo
-- el mismo directo: nadie tiene que volver a escribir por un corte.
CREATE OR REPLACE FUNCTION economy_stream_run_start(p_gap integer DEFAULT 900) RETURNS integer
LANGUAGE plpgsql STABLE
SET search_path FROM CURRENT
AS $$
DECLARE
  v_start integer;
  v_prev integer;
BEGIN
  SELECT min(started_at) INTO v_start FROM stream_sessions WHERE ended_at IS NULL;
  IF v_start IS NULL THEN RETURN NULL; END IF;
  FOR i IN 1..50 LOOP
    SELECT min(started_at) INTO v_prev
      FROM stream_sessions
     WHERE ended_at IS NOT NULL
       AND started_at < v_start
       AND ended_at >= v_start - GREATEST(COALESCE(p_gap, 0), 0);
    EXIT WHEN v_prev IS NULL;
    v_start := v_prev;
  END LOOP;
  RETURN v_start;
END $$;

-- ═════════════════════ las tres vías ═════════════════════

-- Un mensaje en el chat (de una cuenta vinculada y sin baneo; los comandos no
-- cuentan). Con directo: activa los puntos de este directo si aún no lo
-- estaban y apunta la hora del mensaje. Sin directo no hace nada. Devuelve si
-- ha quedado activado.
CREATE OR REPLACE FUNCTION watch_presence_chat(p_user_id integer, p_platform text) RETURNS boolean
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $$
DECLARE
  v_now integer := extract(epoch FROM now())::integer;
  v_run integer := economy_stream_run_start();
BEGIN
  IF v_run IS NULL OR p_platform IS NULL OR p_platform NOT IN ('kick', 'twitch') THEN RETURN false; END IF;

  INSERT INTO watch_presence AS w (user_id, run_start, activated_at, chat_at, chat_platform)
  VALUES (p_user_id, v_run, v_now, v_now, p_platform)
  ON CONFLICT (user_id) DO UPDATE
    SET chat_at = v_now,
        chat_platform = p_platform,
        -- Otro directo: empieza de cero.
        activated_at = CASE WHEN w.run_start = v_run THEN w.activated_at ELSE v_now END,
        heartbeat_at = CASE WHEN w.run_start = v_run THEN w.heartbeat_at END,
        heartbeat_platform = CASE WHEN w.run_start = v_run THEN w.heartbeat_platform END,
        twitch_seen_at = CASE WHEN w.run_start = v_run THEN w.twitch_seen_at END,
        run_start = v_run;
  RETURN true;
END $$;

-- Latido de la extensión (pestaña del canal visible y vídeo reproduciéndose).
-- Solo cuenta con directo y con los puntos de este directo ya activados por un
-- mensaje; y como mucho uno cada `p_min_gap` segundos. Devuelve
-- {live, active, counted}.
CREATE OR REPLACE FUNCTION watch_presence_heartbeat(
  p_user_id integer, p_platform text, p_min_gap integer DEFAULT 45
) RETURNS jsonb
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $$
DECLARE
  v_now integer := extract(epoch FROM now())::integer;
  v_run integer := economy_stream_run_start();
  v_rows integer;
BEGIN
  IF v_run IS NULL THEN
    RETURN jsonb_build_object('live', false, 'active', false, 'counted', false);
  END IF;
  IF p_platform IS NULL OR p_platform NOT IN ('kick', 'twitch') THEN RAISE EXCEPTION 'INVALID_PLATFORM'; END IF;

  IF NOT EXISTS (SELECT 1 FROM watch_presence WHERE user_id = p_user_id AND run_start = v_run) THEN
    RETURN jsonb_build_object('live', true, 'active', false, 'counted', false);
  END IF;

  UPDATE watch_presence
     SET heartbeat_at = v_now, heartbeat_platform = p_platform
   WHERE user_id = p_user_id AND run_start = v_run
     AND (heartbeat_at IS NULL OR v_now - heartbeat_at >= GREATEST(COALESCE(p_min_gap, 0), 0));
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN jsonb_build_object('live', true, 'active', true, 'counted', v_rows > 0);
END $$;

-- La lista de conectados al chat de Twitch (sus ids de Twitch), leída ahora.
-- Apunta que la lista se ha podido leer y marca como vistos a los que ya
-- tenían activados los puntos de este directo. Devuelve a cuántos ha marcado.
CREATE OR REPLACE FUNCTION watch_presence_twitch(p_twitch_ids text[]) RETURNS integer
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $$
DECLARE
  v_now integer := extract(epoch FROM now())::integer;
  v_run integer := economy_stream_run_start();
  v_rows integer := 0;
BEGIN
  INSERT INTO watch_presence_state (id, twitch_ok_at) VALUES (true, v_now)
  ON CONFLICT (id) DO UPDATE SET twitch_ok_at = v_now;
  IF v_run IS NULL OR p_twitch_ids IS NULL OR cardinality(p_twitch_ids) = 0 THEN RETURN 0; END IF;

  UPDATE watch_presence w
     SET twitch_seen_at = v_now
    FROM users u
   WHERE u.id = w.user_id
     AND w.run_start = v_run
     AND u.twitch_id IS NOT NULL
     AND u.twitch_id::text = ANY (p_twitch_ids);
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows;
END $$;

-- ═════════════════════ quién está en el directo ahora ═════════════════════

-- Los usuarios que cobran este minuto: tienen activados los puntos de este
-- directo y se les detecta por alguna vía. Cada usuario sale una sola vez.
--   p_heartbeat_seconds  cuánto vale un latido de la extensión (llega uno por minuto)
--   p_twitch_seconds     cuánto vale haber salido en la lista de Twitch (se lee cada minuto)
--   p_message_seconds    cuánto vale un mensaje sin extensión (60 minutos)
--   p_grace_seconds      recién escrito: cuenta en cualquier plataforma
CREATE OR REPLACE FUNCTION watch_present_users(
  p_now integer,
  p_heartbeat_seconds integer DEFAULT 100,
  p_twitch_seconds integer DEFAULT 150,
  p_message_seconds integer DEFAULT 3600,
  p_grace_seconds integer DEFAULT 300
) RETURNS TABLE (user_id integer)
LANGUAGE plpgsql STABLE
SET search_path FROM CURRENT
AS $$
DECLARE
  v_run integer := economy_stream_run_start();
  -- ¿Se está pudiendo leer la lista de conectados de Twitch?
  v_twitch_ok boolean := COALESCE(
    (SELECT s.twitch_ok_at >= p_now - 180 FROM watch_presence_state s WHERE s.id), false);
BEGIN
  IF v_run IS NULL THEN RETURN; END IF;
  RETURN QUERY
    SELECT w.user_id
      FROM watch_presence w
     WHERE w.run_start = v_run
       AND (
            (w.heartbeat_at IS NOT NULL AND w.heartbeat_at >= p_now - p_heartbeat_seconds)
         OR (w.twitch_seen_at IS NOT NULL AND w.twitch_seen_at >= p_now - p_twitch_seconds)
         OR (w.chat_at IS NOT NULL AND w.chat_at > p_now - p_grace_seconds)
         OR (w.chat_at IS NOT NULL AND w.chat_at > p_now - p_message_seconds
             AND (w.chat_platform IS DISTINCT FROM 'twitch' OR NOT v_twitch_ok))
       );
END $$;

-- Cómo está un usuario ahora mismo (para la extensión y la web):
-- {live, active, earning, until}. `until` = hasta cuándo le vale su último
-- mensaje si no hay otra vía (segundos Unix), o null.
CREATE OR REPLACE FUNCTION watch_presence_status(p_user_id integer) RETURNS jsonb
LANGUAGE plpgsql STABLE
SET search_path FROM CURRENT
AS $$
DECLARE
  v_now integer := extract(epoch FROM now())::integer;
  v_run integer := economy_stream_run_start();
  w watch_presence%ROWTYPE;
BEGIN
  IF v_run IS NULL THEN
    RETURN jsonb_build_object('live', false, 'active', false, 'earning', false, 'until', NULL);
  END IF;
  SELECT * INTO w FROM watch_presence WHERE user_id = p_user_id AND run_start = v_run;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('live', true, 'active', false, 'earning', false, 'until', NULL);
  END IF;
  RETURN jsonb_build_object(
    'live', true,
    'active', true,
    'earning', EXISTS (SELECT 1 FROM watch_present_users(v_now) p WHERE p.user_id = p_user_id),
    'until', CASE WHEN w.chat_at IS NULL THEN NULL ELSE w.chat_at + 3600 END
  );
END $$;

-- ═════════════════════ los tres repartos, con la regla nueva ═════════════════════
-- Son las mismas funciones de la 0037, la 0032 y la 0048: lo único que cambia
-- es a quién pagan (watch_present_users en vez de la ventana de chat).

-- ───────────────────── puntos por minuto y racha (0037) ─────────────────────

CREATE OR REPLACE FUNCTION economy_watch_tick(
  p_points_per_minute integer,
  p_chat_window_seconds integer,
  p_streak_minutes integer,
  p_bonus_from_day integer DEFAULT NULL,
  p_bonus_pct integer DEFAULT NULL,
  p_box_every integer DEFAULT NULL,
  p_streak_first integer DEFAULT 50,
  p_streak_step integer DEFAULT 50,
  p_streak_max integer DEFAULT 300,
  p_week_every integer DEFAULT 7,
  p_week_points integer DEFAULT 1000
) RETURNS jsonb
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $$
DECLARE
  v_now integer := extract(epoch FROM now())::integer;
  v_minute bigint := floor(extract(epoch FROM now()) / 60)::bigint;
  v_month text := ad_month(extract(epoch FROM now())::integer);
  v_day date;
  v_prev date;
  v_started integer;
  r record;
  v_cur integer;
  v_best integer;
  v_last date;
  v_month_pct integer;
  v_points integer;
  v_minutes integer;
  v_new integer;
  v_streak_points integer;
  v_paid integer := 0;
  v_total bigint := 0;
  v_streak_users integer := 0;
  v_streak_total bigint := 0;
BEGIN
  IF p_points_per_minute < 1 OR p_chat_window_seconds < 1 OR p_streak_minutes < 1
     OR p_streak_first < 0 OR p_streak_step < 0 OR p_streak_max < 0
     OR p_week_every < 0 OR p_week_points < 0 THEN
    RAISE EXCEPTION 'INVALID_ECONOMY_CONFIG';
  END IF;

  -- Sin ningún directo abierto no se paga nada.
  SELECT min(day), min(started_at) INTO v_day, v_started
    FROM stream_sessions WHERE ended_at IS NULL;
  IF v_day IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'NOT_LIVE');
  END IF;

  -- Un minuto se paga una sola vez aunque el cron se solape o se repita.
  INSERT INTO watch_ticks (minute, day, created_at) VALUES (v_minute, v_day, v_now)
  ON CONFLICT (minute) DO NOTHING;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', true, 'duplicate', true, 'minute', v_minute, 'paid', 0, 'points', 0);
  END IF;

  INSERT INTO live_days (day, first_started_at) VALUES (v_day, v_started)
  ON CONFLICT (day) DO NOTHING;
  v_prev := economy_prev_live_day(v_day);

  FOR r IN
    SELECT u.id
      FROM watch_present_users(v_now) wp
      JOIN users u ON u.id = wp.user_id
     WHERE NOT COALESCE(u.is_banned, false)
     ORDER BY u.id
  LOOP
    v_cur := NULL; v_best := NULL; v_last := NULL;
    SELECT current_streak, best_streak, last_day INTO v_cur, v_best, v_last
      FROM user_streaks WHERE user_id = r.id FOR UPDATE;

    -- Solo queda el posible porcentaje del leaderboard del mes anterior (hoy a 0).
    v_month_pct := COALESCE(
      (SELECT multiplier_pct FROM user_month_bonus WHERE user_id = r.id AND month = v_month), 0);
    v_points := (p_points_per_minute * (100 + v_month_pct)) / 100;

    IF v_points > 0 THEN
      PERFORM points_move(
        r.id, v_points, 'credit', 'watch', 'watch_tick', v_minute::text,
        'watch:' || r.id || ':' || v_minute
      );
      v_paid := v_paid + 1;
      v_total := v_total + v_points;
    END IF;

    INSERT INTO user_watch_days (user_id, day, minutes) VALUES (r.id, v_day, 1)
    ON CONFLICT (user_id, day) DO UPDATE SET minutes = user_watch_days.minutes + 1
    RETURNING minutes INTO v_minutes;

    -- Primera vez que hoy llega a los minutos de racha: sube la racha y cobra.
    IF v_minutes >= p_streak_minutes AND (v_last IS NULL OR v_last < v_day) THEN
      v_new := CASE
        WHEN v_prev IS NOT NULL AND v_last = v_prev THEN COALESCE(v_cur, 0) + 1
        ELSE 1
      END;
      INSERT INTO user_streaks (user_id, current_streak, best_streak, last_day, updated_at)
      VALUES (r.id, v_new, v_new, v_day, v_now)
      ON CONFLICT (user_id) DO UPDATE
        SET current_streak = v_new,
            best_streak = GREATEST(user_streaks.best_streak, v_new),
            last_day = v_day,
            updated_at = v_now;

      v_streak_points := LEAST(p_streak_first + (v_new - 1) * p_streak_step, p_streak_max);
      IF v_streak_points > 0 THEN
        PERFORM points_move(
          r.id, v_streak_points, 'credit', 'streak', 'streak_day', v_day::text,
          'streak:' || r.id || ':' || v_day,
          jsonb_build_object('day', v_new)
        );
        v_streak_users := v_streak_users + 1;
        v_streak_total := v_streak_total + v_streak_points;
      END IF;

      IF p_week_every > 0 AND p_week_points > 0 AND v_new % p_week_every = 0 THEN
        PERFORM points_move(
          r.id, p_week_points, 'credit', 'streak_week', 'streak_day', v_day::text,
          'streak_week:' || r.id || ':' || v_day,
          jsonb_build_object('day', v_new)
        );
        v_streak_total := v_streak_total + p_week_points;
      END IF;
    END IF;
  END LOOP;

  UPDATE watch_ticks SET users_paid = v_paid, points_total = v_total WHERE minute = v_minute;
  DELETE FROM watch_ticks WHERE minute < v_minute - 4320;

  RETURN jsonb_build_object(
    'ok', true, 'duplicate', false, 'minute', v_minute, 'day', v_day,
    'paid', v_paid, 'points', v_total,
    'streak_users', v_streak_users, 'streak_points', v_streak_total
  );
END $$;

-- ───────────────────── puntos VIP por minuto (0032) ─────────────────────

CREATE OR REPLACE FUNCTION vip_watch_tick(
  p_rate_one integer, p_rate_two integer, p_rate_three integer, p_chat_window_seconds integer
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $$
DECLARE
  v_now integer := extract(epoch FROM now())::integer;
  v_minute bigint := floor(extract(epoch FROM now()) / 60)::bigint;
  v_one integer := GREATEST(COALESCE(p_rate_one, 0), 0);
  v_two integer := GREATEST(COALESCE(p_rate_two, p_rate_one, 0), 0);
  v_three integer := GREATEST(COALESCE(p_rate_three, p_rate_two, p_rate_one, 0), 0);
  r record;
  v_key text;
  v_amount integer;
  v_paid integer := 0;
  v_points bigint := 0;
BEGIN
  IF v_one <= 0 AND v_two <= 0 AND v_three <= 0 THEN
    RETURN jsonb_build_object('ok', true, 'minute', v_minute, 'paid', 0, 'points', 0);
  END IF;
  IF p_chat_window_seconds IS NULL OR p_chat_window_seconds < 1 THEN
    RAISE EXCEPTION 'INVALID_ECONOMY_CONFIG';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM stream_sessions WHERE ended_at IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'NOT_LIVE');
  END IF;

  FOR r IN
    SELECT u.id, u.verified_casinos
      FROM watch_present_users(v_now) wp
      JOIN users u ON u.id = wp.user_id
     WHERE NOT COALESCE(u.is_banned, false)
       AND u.is_verified
     ORDER BY u.id
  LOOP
    v_amount := CASE WHEN r.verified_casinos >= 3 THEN v_three
                     WHEN r.verified_casinos = 2 THEN v_two
                     ELSE v_one END;
    v_key := 'vip_watch:' || r.id || ':' || v_minute;
    IF v_amount > 0 AND NOT EXISTS (SELECT 1 FROM vip_transactions WHERE idempotency_key = v_key) THEN
      PERFORM vip_move(r.id, v_amount, 'credit', 'watch', 'watch_tick', v_minute::text, v_key,
                       jsonb_build_object('casinos', r.verified_casinos));
      v_paid := v_paid + 1;
      v_points := v_points + v_amount;
    END IF;
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'minute', v_minute, 'paid', v_paid, 'points', v_points);
END $$;

-- ───────────────────── puntos en directo: lluvias (0048) ─────────────────────

CREATE OR REPLACE FUNCTION economy_grant_stream_points(
  p_points integer,
  p_daily_cap integer,
  p_window_seconds integer,
  p_bigwin_from integer,
  p_maxwin_from integer,
  p_issuer_platform text,
  p_issuer_id text,
  p_event_id text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $$
DECLARE
  v_now integer := extract(epoch FROM now())::integer;
  -- Medianoche de hoy en Andorra, en segundos Unix.
  v_day_start integer := extract(epoch FROM (
    date_trunc('day', now() AT TIME ZONE 'Europe/Andorra') AT TIME ZONE 'Europe/Andorra'
  ))::integer;
  v_started integer;
  v_session bigint;
  v_prev rain_events%ROWTYPE;
  v_used bigint;
  v_left integer;
  v_give integer;
  v_kind text;
  v_tx_kind text;
  v_id bigint;
  v_recipients integer := 0;
  r record;
BEGIN
  IF p_points IS NULL OR p_points < 1 OR p_daily_cap IS NULL OR p_daily_cap < 0
     OR p_window_seconds IS NULL OR p_window_seconds < 1
     OR p_bigwin_from IS NULL OR p_bigwin_from < 1
     OR p_maxwin_from IS NULL OR p_maxwin_from < p_bigwin_from THEN
    RAISE EXCEPTION 'INVALID_ECONOMY_CONFIG';
  END IF;

  -- Un solo reparto a la vez (el mismo cerrojo que economy_grant_rain): la
  -- suma del día y el alta no se pisan.
  PERFORM pg_advisory_xact_lock(7210021);

  SELECT COALESCE(sum(points), 0) INTO v_used FROM rain_events WHERE created_at >= v_day_start;
  v_left := GREATEST(p_daily_cap - v_used, 0)::integer;

  -- El mismo aviso recibido dos veces (reintento del webhook) no paga dos veces.
  IF p_event_id IS NOT NULL THEN
    SELECT * INTO v_prev FROM rain_events WHERE event_id = p_event_id;
    IF FOUND THEN
      RETURN jsonb_build_object('ok', true, 'duplicate', true, 'id', v_prev.id, 'kind', v_prev.kind,
        'recipients', v_prev.recipients, 'points', v_prev.points, 'left', v_left);
    END IF;
  END IF;

  SELECT min(started_at), min(id) INTO v_started, v_session
    FROM stream_sessions WHERE ended_at IS NULL;
  IF v_started IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'NOT_LIVE', 'left', v_left);
  END IF;

  -- Doble pulsación o doble envío: el mismo emisor no reparte dos veces en 3 segundos.
  IF p_issuer_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM rain_events
     WHERE issuer_platform IS NOT DISTINCT FROM p_issuer_platform
       AND issuer_id = p_issuer_id AND created_at > v_now - 3
  ) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'TOO_FAST', 'left', v_left);
  END IF;

  IF v_left < 1 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'DAILY_CAP', 'left', 0);
  END IF;

  v_give := LEAST(p_points, v_left);
  v_kind := CASE
    WHEN v_give >= p_maxwin_from THEN 'maxwin'
    WHEN v_give >= p_bigwin_from THEN 'bigwin'
    ELSE 'lluvia'
  END;
  -- Motivo en el libro de puntos: la lluvia conserva 'rain'.
  v_tx_kind := CASE v_kind WHEN 'lluvia' THEN 'rain' ELSE v_kind END;

  INSERT INTO rain_events
    (kind, points, window_seconds, issuer_platform, issuer_id, event_id,
     stream_session_id, stream_started_at, created_at)
  VALUES
    (v_kind, v_give, p_window_seconds, p_issuer_platform, p_issuer_id, p_event_id,
     v_session, v_started, v_now)
  RETURNING id INTO v_id;

  FOR r IN
    SELECT u.id
      FROM watch_present_users(v_now) wp
      JOIN users u ON u.id = wp.user_id
     WHERE NOT COALESCE(u.is_banned, false)
     ORDER BY u.id
  LOOP
    PERFORM points_move(
      r.id, v_give, 'credit', v_tx_kind, 'rain_event', v_id::text,
      'rain:' || v_id || ':' || r.id,
      jsonb_build_object('kind', v_kind)
    );
    v_recipients := v_recipients + 1;
  END LOOP;

  UPDATE rain_events
     SET recipients = v_recipients, total_points = v_recipients::bigint * v_give
   WHERE id = v_id;

  RETURN jsonb_build_object('ok', true, 'duplicate', false, 'id', v_id, 'kind', v_kind,
    'recipients', v_recipients, 'points', v_give, 'left', v_left - v_give);
END $$;

-- ═════════════════════ textos legales guardados ═════════════════════

-- Si los Términos (o las Bases) están guardados en la base de datos, se cambia
-- la frase de cómo se ganan los puntos y la fecha de «Última actualización». Si
-- no lo están (la web usa entonces su texto por defecto, que ya lleva el
-- cambio) o ya tienen la frase nueva, no hace nada.
DO $$
BEGIN
  IF to_regclass('legal_pages') IS NOT NULL THEN
    UPDATE legal_pages
       SET body = regexp_replace(
             replace(
               replace(
                 body,
                 'viendo los directos de MateoZ y participando en el chat',
                 'viendo los directos de MateoZ tras escribir al menos un mensaje en el chat (la permanencia se comprueba con la extensión, la lista de conectados de Twitch o un mensaje por hora)'
               ),
               'viendo el directo y participando en el chat',
               'viendo el directo tras escribir al menos un mensaje en el chat; la permanencia se comprueba con la extensión, la lista de conectados de Twitch o un mensaje por hora'
             ),
             'Última actualización: [^.\n]*\.',
             'Última actualización: 1 de diciembre de 2026.'
           )
     WHERE body LIKE '%viendo los directos de MateoZ y participando en el chat%'
        OR body LIKE '%viendo el directo y participando en el chat%';
  END IF;
END $$;

-- ═════════════════════ permisos ═════════════════════

-- Solo las ejecuta el servidor (service_role).
DO $$
DECLARE
  fn text;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'economy_stream_run_start(integer)',
    'watch_presence_chat(integer, text)',
    'watch_presence_heartbeat(integer, text, integer)',
    'watch_presence_twitch(text[])',
    'watch_present_users(integer, integer, integer, integer, integer)',
    'watch_presence_status(integer)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', fn);
    BEGIN
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM anon, authenticated', fn);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn);
    EXCEPTION WHEN undefined_object THEN NULL; -- roles de Supabase ausentes
    END;
  END LOOP;
END $$;

DO $$ BEGIN
  REVOKE ALL ON TABLE watch_presence, watch_presence_state FROM anon, authenticated;
EXCEPTION WHEN undefined_object THEN NULL; END $$;

NOTIFY pgrst, 'reload schema';
