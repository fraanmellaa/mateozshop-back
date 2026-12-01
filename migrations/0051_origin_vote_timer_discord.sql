-- 0051 · Origen de cada apuesta, tiempo para votar y eventos para Discord (1 dic 2026).
--
-- Aplicar a mano en el SQL editor de Supabase, DESPUÉS de la 0049 y la 0050.
-- Se puede ejecutar más de una vez. No borra ni cambia datos.
--
-- Qué añade:
--
--  1. Origen de cada jugada. Los overlays enseñan las últimas apuestas con el
--     nombre y desde dónde se hicieron: Kick, Twitch, extensión/web o Discord.
--       · `classic_prediction_bet_log`: una fila por jugada de una Classic
--         (también cuando alguien sube su apuesta).
--       · `stream_prediction_votes.origin`: desde dónde se votó en «¿cuánto paga?».
--       · El nombre que se enseña es el de la plataforma desde la que jugó
--         (`stream_origin_name`): el de Kick, el de Twitch o, en la web, la
--         extensión y Discord, el de la tienda (que es el de Discord).
--
--  2. Tiempo para votar en «¿cuánto paga?»: `stream_predictions.closes_at`.
--     Pasada esa hora no entra ningún voto aunque la predicción siga `open`, y
--     `stream_prediction_autoclose` la pasa a `closed` (solo lo hace una llamada).
--
--  3. `stream_events`: lo que lee el bot de Discord (`/api/discord/eventos`):
--     directo encendido, lluvias y las predicciones al abrir, cerrar y resolver.
--
-- Las funciones que ganan un parámetro (`p_origin`, `p_id`) se borran y se
-- vuelven a crear: así no quedan dos versiones con el mismo nombre. El
-- parámetro nuevo va al final y con valor por defecto, de modo que las llamadas
-- de antes (el back que haya publicado) siguen funcionando igual.

SET search_path TO public;

-- ═════════════════════ 1. tablas y columnas ═════════════════════

CREATE TABLE IF NOT EXISTS classic_prediction_bet_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,   -- el orden de las jugadas es el de este id
  prediction_id bigint NOT NULL REFERENCES classic_predictions(id) ON DELETE CASCADE,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  origin text NOT NULL CHECK (origin IN ('kick', 'twitch', 'web', 'discord')),
  option_index smallint NOT NULL CHECK (option_index BETWEEN 0 AND 5),
  amount integer NOT NULL CHECK (amount > 0),           -- lo puesto en ESTA jugada
  created_at integer NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_classic_prediction_bet_log_prediction
  ON classic_prediction_bet_log (prediction_id, id DESC);
ALTER TABLE classic_prediction_bet_log ENABLE ROW LEVEL SECURITY;

ALTER TABLE stream_prediction_votes ADD COLUMN IF NOT EXISTS origin text NOT NULL DEFAULT 'web';
DO $$ BEGIN
  ALTER TABLE stream_prediction_votes ADD CONSTRAINT stream_prediction_votes_origin_check
    CHECK (origin IN ('kick', 'twitch', 'web', 'discord'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Hora (epoch) a la que se cierra sola la votación. NULL = se cierra a mano.
ALTER TABLE stream_predictions ADD COLUMN IF NOT EXISTS closes_at integer;

CREATE TABLE IF NOT EXISTS stream_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  type text NOT NULL CHECK (type IN ('directo_on', 'lluvia', 'apuesta', 'bono')),
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at integer NOT NULL
);
ALTER TABLE stream_events ENABLE ROW LEVEL SECURITY;

-- ═════════════════════ 2. ayudas ═════════════════════

CREATE OR REPLACE FUNCTION stream_clean_origin(p_origin text) RETURNS text
LANGUAGE sql IMMUTABLE
AS $$
  SELECT CASE WHEN p_origin IN ('kick', 'twitch', 'web', 'discord') THEN p_origin ELSE 'web' END
$$;

-- Nombre con el que se enseña a alguien según desde dónde ha jugado.
CREATE OR REPLACE FUNCTION stream_origin_name(p_user_id integer, p_origin text) RETURNS text
LANGUAGE sql STABLE
SET search_path FROM CURRENT
AS $$
  SELECT COALESCE((
    SELECT COALESCE(
             CASE p_origin
               WHEN 'kick' THEN NULLIF(btrim(u.kick_username), '')
               WHEN 'twitch' THEN NULLIF(btrim(u.twitch_username), '')
             END,
             NULLIF(btrim(u.username), ''),
             NULLIF(btrim(u.kick_username), ''),
             NULLIF(btrim(u.twitch_username), ''))
      FROM users u WHERE u.id = p_user_id
  ), 'anónimo')
$$;

-- Apunta un evento para el bot de Discord y devuelve su id. De uno en uno, para
-- que el orden de los ids sea el orden en que se ven. Tira los de más de 7 días.
CREATE OR REPLACE FUNCTION stream_event_add(p_type text, p_data jsonb) RETURNS bigint
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $$
DECLARE
  v_now integer := extract(epoch FROM now())::integer;
  v_id bigint;
BEGIN
  IF p_type IS NULL OR p_type NOT IN ('directo_on', 'lluvia', 'apuesta', 'bono') THEN
    RAISE EXCEPTION 'INVALID_EVENT';
  END IF;
  PERFORM pg_advisory_xact_lock(7210051);
  DELETE FROM stream_events WHERE created_at < v_now - 7 * 86400;
  INSERT INTO stream_events (type, data, created_at)
  VALUES (p_type, COALESCE(p_data, '{}'::jsonb), v_now)
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- ═════════════════════ 3. «¿cuánto paga?»: votar, tiempo y cierre ═════════════════════

-- Pone el tiempo para votar a una predicción recién abierta: se cerrará sola
-- `p_seconds` segundos después de abrirse. Con NULL o 0 se queda en cierre a mano.
CREATE OR REPLACE FUNCTION stream_prediction_set_timer(p_prediction_id bigint, p_seconds integer) RETURNS integer
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $$
DECLARE
  v_closes integer;
BEGIN
  IF p_seconds IS NOT NULL AND (p_seconds < 0 OR p_seconds > 86400) THEN
    RAISE EXCEPTION 'INVALID_PREDICTION';
  END IF;
  UPDATE stream_predictions
     SET closes_at = CASE WHEN COALESCE(p_seconds, 0) = 0 THEN NULL ELSE created_at + p_seconds END
   WHERE id = p_prediction_id AND status = 'open'
  RETURNING closes_at INTO v_closes;
  RETURN v_closes;
END $$;

-- Un voto por persona y predicción (UNIQUE de la 0038), mientras esté abierta y
-- no se haya acabado el tiempo. No se puede cambiar. Gratis: no mueve puntos.
-- Extensión, chat y Discord votan TODOS por aquí; `p_origin` dice desde dónde.
DROP FUNCTION IF EXISTS stream_prediction_vote(bigint, integer, integer, numeric);
CREATE OR REPLACE FUNCTION stream_prediction_vote(
  p_prediction_id bigint,
  p_user_id integer,
  p_option integer DEFAULT NULL,
  p_number numeric DEFAULT NULL,
  p_origin text DEFAULT 'web'
) RETURNS jsonb
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $$
DECLARE
  v_now integer := extract(epoch FROM now())::integer;
  v_banned boolean;
  v_deleted integer;
  p stream_predictions%ROWTYPE;
  v_id bigint;
BEGIN
  SELECT COALESCE(is_banned, false), deleted_at INTO v_banned, v_deleted
    FROM users WHERE id = p_user_id;
  IF NOT FOUND OR v_deleted IS NOT NULL THEN RAISE EXCEPTION 'USER_NOT_FOUND'; END IF;
  IF v_banned THEN RAISE EXCEPTION 'USER_BANNED'; END IF;

  -- FOR SHARE: el cierre (UPDATE) espera a los votos en curso y los votos que
  -- llegan después del cierre ya ven la predicción cerrada.
  SELECT * INTO p FROM stream_predictions WHERE id = p_prediction_id FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PREDICTION_NOT_FOUND'; END IF;
  IF p.status <> 'open' THEN RAISE EXCEPTION 'PREDICTION_CLOSED'; END IF;
  -- Se acabó el tiempo: cerrada aunque nadie la haya pasado todavía a `closed`.
  IF p.closes_at IS NOT NULL AND v_now >= p.closes_at THEN RAISE EXCEPTION 'PREDICTION_CLOSED'; END IF;

  IF p.kind = 'options' THEN
    IF p_option IS NULL OR p_number IS NOT NULL
       OR p_option < 0 OR p_option >= jsonb_array_length(p.options) THEN
      RAISE EXCEPTION 'INVALID_VOTE';
    END IF;
  ELSE
    IF p_number IS NULL OR p_option IS NOT NULL
       OR p_number < -999999999 OR p_number > 999999999 THEN
      RAISE EXCEPTION 'INVALID_VOTE';
    END IF;
  END IF;

  INSERT INTO stream_prediction_votes (prediction_id, user_id, option_index, number_value, origin, created_at)
  VALUES (p_prediction_id, p_user_id, p_option, round(p_number, 2), stream_clean_origin(p_origin), v_now)
  ON CONFLICT (prediction_id, user_id) DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN RAISE EXCEPTION 'ALREADY_VOTED'; END IF;

  RETURN jsonb_build_object('ok', true, 'voteId', v_id);
END $$;

-- Voto sin decir a qué predicción (`!paga 350` en el chat, el bot de Discord):
-- va a la de número que esté abierta. Errores: NO_PREDICTION y los de
-- stream_prediction_vote (PREDICTION_CLOSED, ALREADY_VOTED…).
DROP FUNCTION IF EXISTS stream_prediction_chat_vote(integer, numeric);
CREATE OR REPLACE FUNCTION stream_prediction_chat_vote(
  p_user_id integer, p_number numeric, p_origin text DEFAULT 'kick'
) RETURNS jsonb
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $$
DECLARE
  v_id bigint;
  v_unit text;
  v_vote jsonb;
BEGIN
  SELECT id, unit INTO v_id, v_unit FROM stream_predictions
   WHERE status = 'open' AND kind = 'number' ORDER BY id DESC LIMIT 1;
  IF v_id IS NULL THEN RAISE EXCEPTION 'NO_PREDICTION'; END IF;

  v_vote := stream_prediction_vote(v_id, p_user_id, NULL, p_number, p_origin);
  RETURN v_vote || jsonb_build_object('predictionId', v_id, 'unit', v_unit, 'number', round(p_number, 2));
END $$;

-- Cierre automático: si la predicción abierta ya ha agotado su tiempo, la pasa
-- a `closed` (con la hora a la que tocaba) y devuelve su id. Si no hay nada que
-- cerrar, o ya la cerró otra llamada, devuelve NULL: solo una llamada se lleva
-- el id, y esa es la que avisa del cierre.
CREATE OR REPLACE FUNCTION stream_prediction_autoclose() RETURNS bigint
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $$
DECLARE
  v_now integer := extract(epoch FROM now())::integer;
  v_id bigint;
BEGIN
  UPDATE stream_predictions
     SET status = 'closed', closed_at = closes_at
   WHERE id = (SELECT id FROM stream_predictions
                WHERE status = 'open' AND closes_at IS NOT NULL AND closes_at <= v_now
                ORDER BY id LIMIT 1)
     AND status = 'open'
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- ═════════════════════ 4. «¿cuánto paga?»: lecturas ═════════════════════

-- Lo que enseña el overlay «¿Cuánto paga el bono?»: la predicción de número en
-- marcha o, durante unos segundos, la última resuelta. NULL si no hay ninguna.
-- Con `p_id` devuelve esa predicción esté como esté (para los eventos de Discord).
-- `status` ya cuenta el tiempo: abierta con el tiempo agotado sale como `closed`
-- y con `expired: true` (quien lee llama entonces a stream_prediction_autoclose).
DROP FUNCTION IF EXISTS stream_prediction_overlay(integer);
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
    -- Los 5 más cerca del resultado (mismo criterio que al pagar: empate = quien votó antes).
    'closest', CASE WHEN p.status <> 'resolved' OR p.result_number IS NULL THEN '[]'::jsonb ELSE (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'name', stream_origin_name(c.user_id, c.origin), 'origin', c.origin, 'number', c.number_value
             ) ORDER BY c.distance, c.id), '[]'::jsonb)
        FROM (SELECT v.id, v.user_id, v.origin, v.number_value, abs(v.number_value - p.result_number) AS distance
                FROM stream_prediction_votes v
                JOIN users u ON u.id = v.user_id
               WHERE v.prediction_id = p.id AND v.number_value IS NOT NULL
                 AND NOT COALESCE(u.is_banned, false) AND u.deleted_at IS NULL
               ORDER BY abs(v.number_value - p.result_number), v.id
               LIMIT 5) c
    ) END,
    'slot', prediction_slot_json(p.slot_id, p.slot_bet)
  );
END $$;

-- Lo que enseña la extensión a un usuario. Igual que antes, más `closesAt` y
-- `now` (hora del servidor, para la cuenta atrás) y con el tiempo ya contado
-- en `status` (ver stream_prediction_overlay).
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
      ELSE jsonb_build_object('name', COALESCE(v_winner_name, ''), 'isMe', p.winner_user_id = p_user_id) END
  );
END $$;

-- Listado del panel: igual que antes, más `closesAt`.
CREATE OR REPLACE FUNCTION stream_prediction_admin_list(p_limit integer DEFAULT 30) RETURNS jsonb
LANGUAGE sql STABLE
SET search_path FROM CURRENT
AS $$
  SELECT COALESCE(jsonb_agg(item ORDER BY (item->>'id')::bigint DESC), '[]'::jsonb)
    FROM (
      SELECT jsonb_build_object(
        'id', p.id,
        'question', p.question,
        'kind', p.kind,
        'options', COALESCE(p.options, '[]'::jsonb),
        'status', p.status,
        'winnerPoints', p.winner_points,
        'unit', p.unit,
        'slot', prediction_slot_json(p.slot_id, p.slot_bet),
        'streamStartedAt', p.stream_started_at,
        'resultOption', p.result_option,
        'resultNumber', p.result_number,
        'paidPoints', p.paid_points,
        'createdAt', p.created_at,
        'closesAt', p.closes_at,
        'closedAt', p.closed_at,
        'resolvedAt', p.resolved_at,
        'votes', (SELECT count(*) FROM stream_prediction_votes v WHERE v.prediction_id = p.id),
        'optionVotes', CASE WHEN p.kind <> 'options' THEN NULL ELSE (
          SELECT jsonb_agg(
                   (SELECT count(*) FROM stream_prediction_votes v
                     WHERE v.prediction_id = p.id AND v.option_index = o.ord - 1)
                   ORDER BY o.ord)
            FROM jsonb_array_elements(p.options) WITH ORDINALITY AS o(value, ord)
        ) END,
        'winner', CASE WHEN p.winner_user_id IS NULL THEN NULL ELSE (
          SELECT jsonb_build_object(
                   'id', u.id, 'username', u.username,
                   'number', (SELECT v.number_value FROM stream_prediction_votes v WHERE v.id = p.winner_vote_id))
            FROM users u WHERE u.id = p.winner_user_id
        ) END
      ) AS item
      FROM (
        SELECT * FROM stream_predictions ORDER BY id DESC
         LIMIT LEAST(GREATEST(COALESCE(p_limit, 30), 1), 100)
      ) p
    ) rows
$$;

-- ═════════════════════ 5. Classic: jugar con origen ═════════════════════

-- Igual que la de la 0049 (ver allí las reglas y los errores), con `p_origin`:
-- cada jugada que cobra puntos deja una fila en `classic_prediction_bet_log`.
DROP FUNCTION IF EXISTS classic_prediction_bet_option(integer, bigint, integer, integer, text, boolean);
CREATE OR REPLACE FUNCTION classic_prediction_bet_option(
  p_user_id integer,
  p_prediction_id bigint,
  p_option integer,
  p_amount integer,
  p_request_id text,
  p_all boolean DEFAULT false,
  p_origin text DEFAULT 'web'
) RETURNS jsonb
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $$
DECLARE
  v_now integer := extract(epoch FROM now())::integer;
  v_all boolean := COALESCE(p_all, false);
  p classic_predictions%ROWTYPE;
  b classic_prediction_bets%ROWTYPE;
  v_has_bet boolean;
  v_key text;
  v_min integer;
  v_room integer;
  v_have integer;
  v_amount integer;
  v_balance integer;
  v_side text;
BEGIN
  IF p_option IS NULL OR p_option < 0 OR p_option > 5
     OR (NOT v_all AND (p_amount IS NULL OR p_amount < 1))
     OR p_request_id IS NULL OR char_length(p_request_id) < 8 OR char_length(p_request_id) > 64 THEN
    RAISE EXCEPTION 'INVALID_BET';
  END IF;
  v_side := chr(97 + p_option);

  -- Bloquea la predicción: las jugadas van de una en una y el cierre o el
  -- resultado esperan a las que estén en curso.
  SELECT * INTO p FROM classic_predictions WHERE id = p_prediction_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PREDICTION_NOT_FOUND'; END IF;
  IF p_option >= jsonb_array_length(p.options) THEN RAISE EXCEPTION 'INVALID_BET'; END IF;

  PERFORM 1 FROM users WHERE id = p_user_id AND deleted_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'USER_NOT_FOUND'; END IF;

  SELECT * INTO b FROM classic_prediction_bets WHERE prediction_id = p.id AND user_id = p_user_id;
  v_has_bet := FOUND;

  v_key := 'cpred:' || p.id || ':' || p_user_id || ':' || p_request_id;
  IF EXISTS (SELECT 1 FROM point_transactions WHERE idempotency_key = v_key) THEN
    RETURN jsonb_build_object('ok', true, 'duplicate', true, 'predictionId', p.id,
      'option', b.option_index, 'side', b.side, 'amount', b.amount, 'added', 0,
      'pools', p.pools, 'poolA', p.pool_a, 'poolB', p.pool_b,
      'balance', (SELECT total_points - used_points FROM users WHERE id = p_user_id));
  END IF;

  IF NOT classic_prediction_votable(p.status, p.lock_mode, p.locks_at, p.live_day, v_now,
                                    classic_prediction_live_day()) THEN
    RAISE EXCEPTION 'PREDICTION_CLOSED';
  END IF;

  IF v_has_bet AND b.option_index <> p_option THEN
    RAISE EXCEPTION 'SIDE_LOCKED' USING DETAIL = b.option_index::text;
  END IF;

  -- La primera jugada respeta el mínimo; al añadir vale cualquier cantidad. El
  -- máximo es sobre el total que lleva puesto.
  v_min := CASE WHEN v_has_bet THEN 1 ELSE p.min_bet END;
  v_room := p.max_bet - CASE WHEN v_has_bet THEN b.amount ELSE 0 END;

  IF v_all THEN
    SELECT GREATEST(total_points - used_points, 0) INTO v_have FROM users WHERE id = p_user_id;
    v_amount := LEAST(v_have, v_room);
    IF v_room < v_min THEN
      RAISE EXCEPTION 'BET_OUT_OF_RANGE' USING DETAIL = v_min::text || ':' || GREATEST(v_room, 0)::text;
    END IF;
    IF v_amount < v_min THEN RAISE EXCEPTION 'INSUFFICIENT_POINTS'; END IF;
  ELSE
    v_amount := p_amount;
    IF v_amount < v_min OR v_amount > v_room THEN
      RAISE EXCEPTION 'BET_OUT_OF_RANGE' USING DETAIL = v_min::text || ':' || GREATEST(v_room, 0)::text;
    END IF;
  END IF;

  v_balance := points_move(p_user_id, v_amount, 'debit', 'prediction_bet', 'classic_prediction', p.id::text,
                           v_key, jsonb_build_object('side', v_side, 'option', p_option));

  IF v_has_bet THEN
    UPDATE classic_prediction_bets
       SET amount = amount + v_amount, updated_at = v_now
     WHERE prediction_id = p.id AND user_id = p_user_id;
  ELSE
    INSERT INTO classic_prediction_bets (prediction_id, user_id, side, option_index, amount, created_at, updated_at)
    VALUES (p.id, p_user_id, v_side, p_option, v_amount, v_now, v_now);
  END IF;

  INSERT INTO classic_prediction_bet_log (prediction_id, user_id, origin, option_index, amount, created_at)
  VALUES (p.id, p_user_id, stream_clean_origin(p_origin), p_option, v_amount, v_now);

  UPDATE classic_predictions
     SET pools = classic_prediction_bump(pools, p_option, v_amount),
         bettors = classic_prediction_bump(bettors, p_option, CASE WHEN v_has_bet THEN 0 ELSE 1 END),
         pool_a = pool_a + CASE WHEN p_option = 0 THEN v_amount ELSE 0 END,
         pool_b = pool_b + CASE WHEN p_option = 1 THEN v_amount ELSE 0 END,
         bettors_a = bettors_a + CASE WHEN p_option = 0 AND NOT v_has_bet THEN 1 ELSE 0 END,
         bettors_b = bettors_b + CASE WHEN p_option = 1 AND NOT v_has_bet THEN 1 ELSE 0 END
   WHERE id = p.id
  RETURNING pools, pool_a, pool_b INTO p.pools, p.pool_a, p.pool_b;

  RETURN jsonb_build_object('ok', true, 'duplicate', false, 'predictionId', p.id,
    'option', p_option, 'side', v_side,
    'amount', CASE WHEN v_has_bet THEN b.amount ELSE 0 END + v_amount, 'added', v_amount,
    'pools', p.pools, 'poolA', p.pool_a, 'poolB', p.pool_b, 'balance', v_balance);
END $$;

-- Jugada sin decir a qué predicción (`!bet A 500` en el chat, el bot de
-- Discord): a la última abierta en la que aún se pueda jugar. Error propio:
-- NO_PREDICTION.
DROP FUNCTION IF EXISTS classic_prediction_chat_bet(integer, integer, integer, text, boolean);
CREATE OR REPLACE FUNCTION classic_prediction_chat_bet(
  p_user_id integer,
  p_option integer,
  p_amount integer,
  p_request_id text,
  p_all boolean DEFAULT false,
  p_origin text DEFAULT 'kick'
) RETURNS jsonb
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $$
DECLARE
  v_now integer := extract(epoch FROM now())::integer;
  v_day date := classic_prediction_live_day();
  v_id bigint;
BEGIN
  SELECT c.id INTO v_id FROM classic_predictions c
   WHERE c.status = 'open'
     AND classic_prediction_votable(c.status, c.lock_mode, c.locks_at, c.live_day, v_now, v_day)
   ORDER BY c.id DESC
   LIMIT 1;
  IF v_id IS NULL THEN RAISE EXCEPTION 'NO_PREDICTION'; END IF;

  RETURN classic_prediction_bet_option(p_user_id, v_id, p_option, p_amount, p_request_id, p_all, p_origin);
END $$;

-- Lo que enseña el overlay de apuestas (ver la 0049), más `recentBets`: las 10
-- últimas jugadas, de la más nueva a la más vieja, con nombre y origen. Con
-- `p_id` devuelve esa predicción esté como esté (para los eventos de Discord).
DROP FUNCTION IF EXISTS classic_prediction_overlay(integer);
CREATE OR REPLACE FUNCTION classic_prediction_overlay(
  p_result_seconds integer DEFAULT 60, p_id bigint DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql STABLE
SET search_path FROM CURRENT
AS $$
DECLARE
  v_now integer := extract(epoch FROM now())::integer;
  v_day date := classic_prediction_live_day();
  p classic_predictions%ROWTYPE;
BEGIN
  IF p_id IS NOT NULL THEN
    SELECT c.* INTO p FROM classic_predictions c WHERE c.id = p_id;
  ELSE
    SELECT c.* INTO p FROM classic_predictions c
     WHERE c.status IN ('open', 'locked')
        OR (c.status = 'resolved' AND c.resolved_at >= v_now - GREATEST(COALESCE(p_result_seconds, 0), 0))
     ORDER BY classic_prediction_votable(c.status, c.lock_mode, c.locks_at, c.live_day, v_now, v_day) DESC,
              (c.status = 'resolved') DESC,
              c.id DESC
     LIMIT 1;
  END IF;
  IF NOT FOUND THEN RETURN NULL; END IF;

  RETURN classic_prediction_json(p, v_now, v_day) || jsonb_build_object(
    'now', v_now,
    'recentBets', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'id', l.id, 'name', stream_origin_name(l.user_id, l.origin), 'origin', l.origin,
               'option', l.option_index, 'amount', l.amount
             ) ORDER BY l.id DESC), '[]'::jsonb)
        FROM (SELECT g.id, g.user_id, g.origin, g.option_index, g.amount
                FROM classic_prediction_bet_log g
               WHERE g.prediction_id = p.id
               ORDER BY g.id DESC LIMIT 10) l
    )
  );
END $$;

-- ═════════════════════ permisos ═════════════════════

-- Solo las ejecuta el servidor (service_role): mueven puntos o leen votos.
DO $$
DECLARE
  fn text;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'stream_clean_origin(text)',
    'stream_origin_name(integer, text)',
    'stream_event_add(text, jsonb)',
    'stream_prediction_set_timer(bigint, integer)',
    'stream_prediction_vote(bigint, integer, integer, numeric, text)',
    'stream_prediction_chat_vote(integer, numeric, text)',
    'stream_prediction_autoclose()',
    'stream_prediction_overlay(integer, bigint)',
    'stream_prediction_current(integer, integer)',
    'stream_prediction_admin_list(integer)',
    'classic_prediction_bet_option(integer, bigint, integer, integer, text, boolean, text)',
    'classic_prediction_chat_bet(integer, integer, integer, text, boolean, text)',
    'classic_prediction_overlay(integer, bigint)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', fn);
    BEGIN
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM anon, authenticated', fn);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn);
    EXCEPTION WHEN undefined_object THEN NULL; -- roles de Supabase ausentes
    END;
  END LOOP;
END $$;

-- Solo el servidor lee y escribe las tablas nuevas.
DO $$ BEGIN
  REVOKE ALL ON TABLE classic_prediction_bet_log, stream_events FROM anon, authenticated;
EXCEPTION WHEN undefined_object THEN NULL; END $$;

NOTIFY pgrst, 'reload schema';
