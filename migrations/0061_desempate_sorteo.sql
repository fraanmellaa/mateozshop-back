-- 0061 · «¿Cuánto paga?»: desempate por sorteo (2 dic 2026).
--
-- Aplicar a mano en el SQL editor de Supabase, DESPUÉS de la 0060. Se puede
-- ejecutar más de una vez. No cambia datos de predicciones ya resueltas.
--
-- Antes: con varios votos a la misma distancia del resultado ganaba quien votó
-- antes. Ahora se sortea entre todos los empatados con la misma probabilidad,
-- en el servidor (gen_random_uuid, generador seguro), y se guardan los
-- empatados en stream_predictions.tied_vote_ids. El overlay los recibe en
-- `tied` (nombre, origen, número, avatar y quién ganó) para la ruleta, y la
-- vista previa del panel avisa de que hay empate.
--
-- stream_prediction_overlay y stream_prediction_current dan también
-- `resolvedAt` (y la segunda, `tied`): con empate, el back no enseña el
-- ganador hasta que acaba la ruleta.
--
-- Las predicciones de opciones (kind = 'options') no cambian.

ALTER TABLE stream_predictions ADD COLUMN IF NOT EXISTS tied_vote_ids bigint[];

CREATE OR REPLACE FUNCTION stream_prediction_resolve(
  p_prediction_id bigint,
  p_option integer DEFAULT NULL,
  p_number numeric DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $$
DECLARE
  v_now integer := extract(epoch FROM now())::integer;
  p stream_predictions%ROWTYPE;
  v_vote bigint;
  v_winner integer;
  v_paid integer := 0;
  v_tied bigint[];
BEGIN
  SELECT * INTO p FROM stream_predictions WHERE id = p_prediction_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PREDICTION_NOT_FOUND'; END IF;

  IF p.status = 'resolved' THEN
    RETURN jsonb_build_object('ok', true, 'duplicate', true,
      'winnerUserId', p.winner_user_id, 'points', p.paid_points);
  END IF;
  IF p.status <> 'closed' THEN RAISE EXCEPTION 'PREDICTION_NOT_CLOSED'; END IF;

  IF p.kind = 'options' THEN
    IF p_option IS NULL OR p_number IS NOT NULL
       OR p_option < 0 OR p_option >= jsonb_array_length(p.options) THEN
      RAISE EXCEPTION 'INVALID_RESULT';
    END IF;
    SELECT v.id, v.user_id INTO v_vote, v_winner
      FROM stream_prediction_votes v
      JOIN users u ON u.id = v.user_id
     WHERE v.prediction_id = p.id AND v.option_index = p_option
       AND NOT COALESCE(u.is_banned, false) AND u.deleted_at IS NULL
     ORDER BY v.id
     LIMIT 1;
  ELSE
    IF p_number IS NULL OR p_option IS NOT NULL
       OR p_number < -999999999 OR p_number > 999999999 THEN
      RAISE EXCEPTION 'INVALID_RESULT';
    END IF;
    -- Los que quedan más cerca (pueden ser varios a la misma distancia).
    SELECT array_agg(t.id ORDER BY t.id) INTO v_tied
      FROM (SELECT v.id, abs(v.number_value - round(p_number, 2)) AS distance,
                   min(abs(v.number_value - round(p_number, 2))) OVER () AS best
              FROM stream_prediction_votes v
              JOIN users u ON u.id = v.user_id
             WHERE v.prediction_id = p.id AND v.number_value IS NOT NULL
               AND NOT COALESCE(u.is_banned, false) AND u.deleted_at IS NULL) t
     WHERE t.distance = t.best;
    IF v_tied IS NOT NULL THEN
      -- Empate: sorteo en el servidor, todos con la misma probabilidad
      -- (gen_random_uuid usa el generador seguro de PostgreSQL).
      SELECT x INTO v_vote FROM unnest(v_tied) AS x ORDER BY gen_random_uuid() LIMIT 1;
      SELECT user_id INTO v_winner FROM stream_prediction_votes WHERE id = v_vote;
      IF array_length(v_tied, 1) < 2 THEN v_tied := NULL; END IF;
    END IF;
  END IF;

  IF v_winner IS NOT NULL THEN
    PERFORM points_move(
      v_winner, p.winner_points, 'credit', 'prediction', 'stream_prediction', p.id::text,
      'prediction:' || p.id,
      jsonb_build_object('voteId', v_vote)
    );
    v_paid := p.winner_points;
  END IF;

  UPDATE stream_predictions
     SET status = 'resolved',
         result_option = CASE WHEN p.kind = 'options' THEN p_option END,
         result_number = CASE WHEN p.kind = 'number' THEN round(p_number, 2) END,
         winner_user_id = v_winner,
         winner_vote_id = v_vote,
         tied_vote_ids = v_tied,
         paid_points = v_paid,
         resolved_at = v_now
   WHERE id = p.id;

  RETURN jsonb_build_object('ok', true, 'duplicate', false,
    'winnerUserId', v_winner, 'points', v_paid, 'tied', COALESCE(array_length(v_tied, 1), 0));
END $$;

CREATE OR REPLACE FUNCTION stream_prediction_overlay(
  p_result_seconds integer DEFAULT 60, p_id bigint DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql STABLE
SET search_path FROM CURRENT
AS $$
DECLARE
  v_now integer := extract(epoch FROM now())::integer;
  p stream_predictions%ROWTYPE;
  v_expired boolean;
BEGIN
  IF p_id IS NOT NULL THEN
    SELECT * INTO p FROM stream_predictions WHERE id = p_id AND kind = 'number';
  ELSE
    SELECT * INTO p FROM stream_predictions
     WHERE kind = 'number'
       AND (status IN ('open', 'closed')
            OR (status = 'resolved' AND resolved_at >= v_now - GREATEST(COALESCE(p_result_seconds, 0), 0)))
     ORDER BY (status IN ('open', 'closed')) DESC, id DESC
     LIMIT 1;
  END IF;
  IF NOT FOUND THEN RETURN NULL; END IF;
  v_expired := p.status = 'open' AND p.closes_at IS NOT NULL AND p.closes_at <= v_now;

  RETURN jsonb_build_object(
    'id', p.id,
    'status', CASE WHEN v_expired THEN 'closed' ELSE p.status END,
    'expired', v_expired,
    'closesAt', p.closes_at,
    'now', v_now,
    'question', p.question,
    'unit', p.unit,
    'winnerPoints', p.winner_points,
    'votes', (SELECT count(*) FROM stream_prediction_votes v WHERE v.prediction_id = p.id),
    'median', (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY v.number_value)
                 FROM stream_prediction_votes v
                WHERE v.prediction_id = p.id AND v.number_value IS NOT NULL),
    -- Los 10 últimos votos, del más nuevo al más viejo.
    'recent', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'id', r.id, 'name', stream_origin_name(r.user_id, r.origin), 'origin', r.origin,
               'number', r.number_value
             ) ORDER BY r.id DESC), '[]'::jsonb)
        FROM (SELECT v.id, v.user_id, v.origin, v.number_value FROM stream_prediction_votes v
               WHERE v.prediction_id = p.id AND v.number_value IS NOT NULL
               ORDER BY v.id DESC LIMIT 10) r
    ),
    'result', p.result_number,
    'winner', CASE WHEN p.status <> 'resolved' OR p.winner_user_id IS NULL THEN NULL ELSE (
      SELECT jsonb_build_object('name', stream_origin_name(v.user_id, v.origin), 'origin', v.origin,
                                'number', v.number_value)
        FROM stream_prediction_votes v WHERE v.id = p.winner_vote_id) END,
    -- Los 5 más cerca del resultado (con empate, el ganador del sorteo primero).
    'closest', CASE WHEN p.status <> 'resolved' OR p.result_number IS NULL THEN '[]'::jsonb ELSE (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'name', stream_origin_name(c.user_id, c.origin), 'origin', c.origin, 'number', c.number_value
             ) ORDER BY c.distance, (c.id = p.winner_vote_id) DESC, c.id), '[]'::jsonb)
        FROM (SELECT v.id, v.user_id, v.origin, v.number_value, abs(v.number_value - p.result_number) AS distance
                FROM stream_prediction_votes v
                JOIN users u ON u.id = v.user_id
               WHERE v.prediction_id = p.id AND v.number_value IS NOT NULL
                 AND NOT COALESCE(u.is_banned, false) AND u.deleted_at IS NULL
               ORDER BY abs(v.number_value - p.result_number), (v.id = p.winner_vote_id) DESC, v.id
               LIMIT 5) c
    ) END,
    'slot', prediction_slot_json(p.slot_id, p.slot_bet),
    'resolvedAt', p.resolved_at,
    -- Empate a la misma distancia: todos los empatados (para la ruleta del
    -- overlay); el ganador ya está sorteado. Null si no hubo empate.
    'tied', CASE WHEN p.status <> 'resolved' OR p.tied_vote_ids IS NULL THEN NULL ELSE (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'name', stream_origin_name(v.user_id, v.origin), 'origin', v.origin,
               'number', v.number_value, 'avatar', NULLIF(u.image, ''),
               'winner', v.id = p.winner_vote_id
             ) ORDER BY v.id), '[]'::jsonb)
        FROM stream_prediction_votes v
        JOIN users u ON u.id = v.user_id
       WHERE v.id = ANY (p.tied_vote_ids)
    ) END
  );
END $$;

CREATE OR REPLACE FUNCTION stream_prediction_preview(p_prediction_id bigint, p_number numeric) RETURNS jsonb
LANGUAGE sql STABLE
SET search_path FROM CURRENT
AS $$
  -- El primero de los más cercanos y, si hay empate, todos los empatados (el
  -- ganador se sortea al dar el resultado, no aquí).
  WITH c AS (
    SELECT v.id, v.user_id, v.origin, v.number_value,
           abs(v.number_value - round(p_number, 2)) AS distance,
           min(abs(v.number_value - round(p_number, 2))) OVER () AS best
      FROM stream_prediction_votes v
      JOIN users u ON u.id = v.user_id
      JOIN stream_predictions p ON p.id = v.prediction_id
     WHERE v.prediction_id = p_prediction_id AND p.kind = 'number' AND v.number_value IS NOT NULL
       AND NOT COALESCE(u.is_banned, false) AND u.deleted_at IS NULL
  )
  SELECT (
    SELECT jsonb_build_object(
             'name', stream_origin_name(f.user_id, f.origin), 'origin', f.origin, 'number', f.number_value,
             'tied', (SELECT CASE WHEN count(*) > 1 THEN jsonb_agg(stream_origin_name(t.user_id, t.origin) ORDER BY t.id) END
                        FROM c t WHERE t.distance = t.best))
      FROM c f
     WHERE f.distance = f.best
     ORDER BY f.id
     LIMIT 1
  )
$$;

CREATE OR REPLACE FUNCTION stream_prediction_current(
  p_user_id integer,
  p_resolved_window_seconds integer DEFAULT 1800
) RETURNS jsonb
LANGUAGE plpgsql STABLE
SET search_path FROM CURRENT
AS $$
DECLARE
  v_now integer := extract(epoch FROM now())::integer;
  p stream_predictions%ROWTYPE;
  v_votes integer;
  v_my stream_prediction_votes%ROWTYPE;
  v_winner_name text;
  v_expired boolean;
BEGIN
  SELECT * INTO p FROM stream_predictions
   WHERE status IN ('open', 'closed')
      OR (status = 'resolved' AND resolved_at >= v_now - GREATEST(COALESCE(p_resolved_window_seconds, 0), 0))
   ORDER BY (status IN ('open', 'closed')) DESC, id DESC
   LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  v_expired := p.status = 'open' AND p.closes_at IS NOT NULL AND p.closes_at <= v_now;

  SELECT count(*) INTO v_votes FROM stream_prediction_votes WHERE prediction_id = p.id;
  SELECT * INTO v_my FROM stream_prediction_votes WHERE prediction_id = p.id AND user_id = p_user_id;
  IF p.winner_user_id IS NOT NULL THEN
    SELECT username INTO v_winner_name FROM users WHERE id = p.winner_user_id;
  END IF;

  RETURN jsonb_build_object(
    'id', p.id,
    'question', p.question,
    'kind', p.kind,
    'options', COALESCE(p.options, '[]'::jsonb),
    'status', CASE WHEN v_expired THEN 'closed' ELSE p.status END,
    'expired', v_expired,
    'closesAt', p.closes_at,
    'now', v_now,
    'winnerPoints', p.winner_points,
    'unit', p.unit,
    'slot', prediction_slot_json(p.slot_id, p.slot_bet),
    'votes', v_votes,
    'myVote', CASE WHEN v_my.id IS NULL THEN NULL
      ELSE jsonb_build_object('option', v_my.option_index, 'number', v_my.number_value) END,
    'result', CASE WHEN p.status <> 'resolved' THEN NULL
      ELSE jsonb_build_object('option', p.result_option, 'number', p.result_number) END,
    'winner', CASE WHEN p.status <> 'resolved' OR p.winner_user_id IS NULL THEN NULL
      ELSE jsonb_build_object('name', COALESCE(v_winner_name, ''), 'isMe', p.winner_user_id = p_user_id) END,
    -- Con empate el back no enseña el ganador hasta que acaba la ruleta del overlay.
    'resolvedAt', p.resolved_at,
    'tied', p.tied_vote_ids IS NOT NULL
  );
END $$;

NOTIFY pgrst, 'reload schema';
