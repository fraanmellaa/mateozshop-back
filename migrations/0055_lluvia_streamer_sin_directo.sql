-- 0055 · El streamer puede lanzar lluvias aunque no esté en directo (1 dic 2026).
--
-- Aplicar a mano en el SQL editor de Supabase, DESPUÉS de la 0054. Se puede
-- ejecutar más de una vez. No borra ni cambia datos.
--
-- Qué cambia: economy_grant_stream_points recibe `p_allow_offline` (por defecto
-- false, así que todo lo que ya la llama sigue igual). Con true no exige
-- directo. El back solo lo manda cuando la lanza el propio MateoZ: Stream Deck,
-- panel con sesión de admin y `!lluvia` escrito por el dueño del canal. Los
-- mods (panel, chat) y el bot de Discord siguen necesitando directo.
--
-- Fuera de directo nadie está «sumando puntos» (watch_present_users solo
-- devuelve gente durante un directo), así que la lluvia sale en el overlay de
-- monedas y en la lista de eventos, pero no la cobra nadie. Para que no gaste
-- el tope diario, las lluvias sin directo que no cobró nadie no cuentan en él.
--
-- Mismo tope diario, misma protección contra reintentos y doble pulsación.

DROP FUNCTION IF EXISTS economy_grant_stream_points(integer, integer, integer, integer, integer, text, text, text);

CREATE OR REPLACE FUNCTION economy_grant_stream_points(
  p_points integer,
  p_daily_cap integer,
  p_window_seconds integer,
  p_bigwin_from integer,
  p_maxwin_from integer,
  p_issuer_platform text,
  p_issuer_id text,
  p_event_id text DEFAULT NULL,
  p_allow_offline boolean DEFAULT false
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

  -- Las lluvias sin directo que no cobró nadie no gastan el tope.
  SELECT COALESCE(sum(points), 0) INTO v_used FROM rain_events
   WHERE created_at >= v_day_start
     AND NOT (stream_session_id IS NULL AND recipients = 0);
  v_left := GREATEST(p_daily_cap - v_used, 0)::integer;

  -- El mismo aviso recibido dos veces (reintento del webhook) no paga dos veces.
  IF p_event_id IS NOT NULL THEN
    SELECT * INTO v_prev FROM rain_events WHERE event_id = p_event_id;
    IF FOUND THEN
      RETURN jsonb_build_object('ok', true, 'duplicate', true, 'id', v_prev.id, 'kind', v_prev.kind,
        'recipients', v_prev.recipients, 'points', v_prev.points, 'left', v_left,
        'live', v_prev.stream_session_id IS NOT NULL);
    END IF;
  END IF;

  SELECT min(started_at), min(id) INTO v_started, v_session
    FROM stream_sessions WHERE ended_at IS NULL;
  IF v_started IS NULL AND NOT COALESCE(p_allow_offline, false) THEN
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
     v_session, COALESCE(v_started, v_now), v_now)
  RETURNING id INTO v_id;

  -- Sin directo, watch_present_users no devuelve a nadie.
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

  -- Sin directo y sin nadie que cobre, no gasta el tope (ver arriba).
  RETURN jsonb_build_object('ok', true, 'duplicate', false, 'id', v_id, 'kind', v_kind,
    'recipients', v_recipients, 'points', v_give, 'live', v_started IS NOT NULL,
    'left', CASE WHEN v_started IS NULL AND v_recipients = 0 THEN v_left ELSE v_left - v_give END);
END $$;

-- Lo repartido hoy que enseña el panel /directo: la misma cuenta que el tope.
CREATE OR REPLACE FUNCTION stream_points_given_today() RETURNS integer
LANGUAGE sql STABLE
SET search_path FROM CURRENT
AS $$
  SELECT COALESCE(sum(points), 0)::integer
    FROM rain_events
   WHERE created_at >= extract(epoch FROM (
           date_trunc('day', now() AT TIME ZONE 'Europe/Andorra') AT TIME ZONE 'Europe/Andorra'
         ))::integer
     AND NOT (stream_session_id IS NULL AND recipients = 0)
$$;

-- ───────────────────── permisos ─────────────────────

DO $$ BEGIN
  REVOKE ALL ON FUNCTION economy_grant_stream_points(integer, integer, integer, integer, integer, text, text, text, boolean) FROM PUBLIC;
  BEGIN
    REVOKE ALL ON FUNCTION economy_grant_stream_points(integer, integer, integer, integer, integer, text, text, text, boolean) FROM anon, authenticated;
    GRANT EXECUTE ON FUNCTION economy_grant_stream_points(integer, integer, integer, integer, integer, text, text, text, boolean) TO service_role;
    REVOKE ALL ON FUNCTION stream_points_given_today() FROM PUBLIC, anon, authenticated;
    GRANT EXECUTE ON FUNCTION stream_points_given_today() TO service_role;
  EXCEPTION WHEN undefined_object THEN NULL; -- roles de Supabase ausentes
  END;
END $$;

NOTIFY pgrst, 'reload schema';
