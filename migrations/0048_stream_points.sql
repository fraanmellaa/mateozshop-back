-- 0048 · Puntos en directo con cantidad libre y tope diario (1 dic 2026).
--
-- Aplicar a mano en el SQL editor de Supabase, después de la 0037. Se puede
-- ejecutar más de una vez. No toca ni borra nada de lo que hay: la función
-- antigua (economy_grant_rain) sigue ahí para el código anterior.
--
-- Qué cambia: ya no hay lluvia, big win y max win con importe fijo y un máximo
-- por directo. MateoZ da la cantidad que quiera (`!lluvia 50` en el chat o un
-- botón del Stream Deck) las veces que quiera, con un único TOPE DIARIO: la
-- suma de lo repartido en el día (hora de Andorra) no pasa del tope, así que
-- nadie cobra más que eso en un día.
--
--  · Los repartos se siguen apuntando en `rain_events` (un reparto = una fila:
--    id, kind, points, created_at). El overlay de monedas lee de ahí.
--  · El tipo (`kind`) sale de la cantidad repartida: lluvia, bigwin o maxwin
--    según los umbrales que manda el código. Decide la animación del overlay y
--    el motivo en el libro de puntos ('rain', 'bigwin', 'maxwin'), como antes.
--  · Si lo pedido no cabe entero en lo que queda del día, se reparte solo lo
--    que queda. Si no queda nada, se rechaza y no se apunta nada.
--  · Cobra quien escribió en el chat dentro de la ventana ANTERIOR al reparto,
--    igual que hasta ahora. Solo con el directo en marcha.

SET search_path TO public;

-- Para sumar lo repartido en el día sin recorrer toda la tabla.
CREATE INDEX IF NOT EXISTS idx_rain_events_created ON rain_events (created_at);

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
      FROM chat_activity ca
      JOIN users u ON u.id = ca.user_id
     WHERE ca.last_chat_at >= v_now - p_window_seconds
       AND ca.last_chat_at <= v_now
       AND NOT COALESCE(u.is_banned, false)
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

-- ───────────────────── permisos ─────────────────────

DO $$ BEGIN
  REVOKE ALL ON FUNCTION economy_grant_stream_points(integer, integer, integer, integer, integer, text, text, text) FROM PUBLIC;
  BEGIN
    REVOKE ALL ON FUNCTION economy_grant_stream_points(integer, integer, integer, integer, integer, text, text, text) FROM anon, authenticated;
    GRANT EXECUTE ON FUNCTION economy_grant_stream_points(integer, integer, integer, integer, integer, text, text, text) TO service_role;
  EXCEPTION WHEN undefined_object THEN NULL; -- roles de Supabase ausentes
  END;
END $$;

NOTIFY pgrst, 'reload schema';
