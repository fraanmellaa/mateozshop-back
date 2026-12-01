-- 0056 · El streamer puede abrir predicciones sin directo, para probarlas (1 dic 2026).
--
-- Aplicar a mano en el SQL editor de Supabase, DESPUÉS de la 0055. Se puede
-- ejecutar más de una vez. No borra ni cambia datos.
--
-- Qué cambia: stream_prediction_create («¿cuánto paga?») recibe
-- `p_allow_offline` (por defecto false, así que todo lo que ya la llama sigue
-- igual). Con true no exige directo. El back solo lo manda cuando la abre el
-- admin (panel de admin o /directo con la sesión de admin); los mods siguen
-- necesitando directo. La predicción abierta sin directo no tiene sesión y no
-- cuenta para el máximo por directo del siguiente directo.
--
-- Las Classic (con puntos) ya se podían abrir sin directo si se cierran a mano
-- o con temporizador: no cambian.

DROP FUNCTION IF EXISTS stream_prediction_create(text, text, jsonb, integer, integer, text);

CREATE OR REPLACE FUNCTION stream_prediction_create(
  p_question text,
  p_kind text,
  p_options jsonb,
  p_winner_points integer,
  p_max_per_stream integer,
  p_admin text DEFAULT NULL,
  p_allow_offline boolean DEFAULT false
) RETURNS jsonb
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $$
DECLARE
  v_now integer := extract(epoch FROM now())::integer;
  v_started integer;
  v_session bigint;
  v_count integer;
  v_question text := btrim(COALESCE(p_question, ''));
  v_options jsonb := NULL;
  v_id bigint;
BEGIN
  IF p_kind NOT IN ('options', 'number')
     OR char_length(v_question) < 3 OR char_length(v_question) > 200
     OR p_winner_points IS NULL OR p_winner_points < 1 OR p_winner_points > 1000000
     OR p_max_per_stream IS NULL OR p_max_per_stream < 0 THEN
    RAISE EXCEPTION 'INVALID_PREDICTION';
  END IF;

  IF p_kind = 'options' THEN
    IF p_options IS NULL OR jsonb_typeof(p_options) <> 'array'
       OR jsonb_array_length(p_options) < 2 OR jsonb_array_length(p_options) > 6 THEN
      RAISE EXCEPTION 'INVALID_PREDICTION';
    END IF;
    SELECT jsonb_agg(btrim(o.value) ORDER BY o.ord) INTO v_options
      FROM jsonb_array_elements_text(p_options) WITH ORDINALITY AS o(value, ord);
    IF EXISTS (
      SELECT 1 FROM jsonb_array_elements_text(v_options) AS o(value)
       WHERE char_length(o.value) < 1 OR char_length(o.value) > 60
    ) OR (
      SELECT count(DISTINCT lower(o.value)) FROM jsonb_array_elements_text(v_options) AS o(value)
    ) <> jsonb_array_length(v_options) THEN
      RAISE EXCEPTION 'INVALID_PREDICTION';
    END IF;
  END IF;

  -- Serializa las altas: el máximo por directo no se puede saltar con dos a la vez.
  PERFORM pg_advisory_xact_lock(7210038);

  SELECT min(started_at), min(id) INTO v_started, v_session
    FROM stream_sessions WHERE ended_at IS NULL;
  IF v_started IS NULL THEN
    IF NOT COALESCE(p_allow_offline, false) THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'NOT_LIVE');
    END IF;
    -- Sin directo (solo el streamer, para probar): sin sesión, y el máximo por
    -- directo se cuenta desde ahora, así que no gasta el del próximo directo.
    v_started := v_now;
  END IF;

  IF EXISTS (SELECT 1 FROM stream_predictions WHERE status IN ('open', 'closed')) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'ALREADY_ACTIVE');
  END IF;

  SELECT count(*) INTO v_count FROM stream_predictions
   WHERE stream_started_at >= v_started AND status <> 'cancelled';
  IF v_count >= p_max_per_stream THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'LIMIT_REACHED');
  END IF;

  INSERT INTO stream_predictions
    (question, kind, options, winner_points, stream_session_id, stream_started_at, created_by, created_at)
  VALUES
    (v_question, p_kind, v_options, p_winner_points, v_session, v_started, p_admin, v_now)
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('ok', true, 'id', v_id);
END $$;

DO $$ BEGIN
  REVOKE ALL ON FUNCTION stream_prediction_create(text, text, jsonb, integer, integer, text, boolean) FROM PUBLIC;
  BEGIN
    REVOKE ALL ON FUNCTION stream_prediction_create(text, text, jsonb, integer, integer, text, boolean) FROM anon, authenticated;
    GRANT EXECUTE ON FUNCTION stream_prediction_create(text, text, jsonb, integer, integer, text, boolean) TO service_role;
  EXCEPTION WHEN undefined_object THEN NULL; -- roles de Supabase ausentes
  END;
END $$;

NOTIFY pgrst, 'reload schema';
