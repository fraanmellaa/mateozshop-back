-- 0049 · Predicciones en el chat y en OBS (1 dic 2026).
--
-- Aplicar a mano en el SQL editor de Supabase, después de la 0038 y la 0042.
-- Se puede ejecutar más de una vez. No borra ni cambia de tipo nada de lo que
-- hay: añade columnas y funciones, y las funciones de antes siguen admitiendo
-- las mismas llamadas (el código anterior y la extensión ya instalada siguen
-- funcionando con las predicciones de dos opciones).
--
-- Qué trae:
--  1. `slots`: lista de slots (bonos) que se gestiona en el panel, para decir de
--     qué bono va una predicción.
--  2. Predicciones del directo («¿cuánto paga?», 0038): unidad (€ o x), slot y
--     apuesta del bono; voto desde el chat (`!paga 350`) y lectura para el
--     overlay de OBS.
--  3. Predicciones Classic (0042): de 2 a 6 opciones en vez de 2; jugada desde
--     el chat (`!bet A 500`, `!bet A all`), slot y lectura para el overlay.
--
-- Classic, cómo se guarda ahora:
--   · `options`, `pools` y `bettors` son listas (una posición por opción) y
--     `winner_index` la posición de la ganadora (0 = A … 5 = F). En las jugadas,
--     `option_index`.
--   · Las columnas de antes (`option_a`, `option_b`, `pool_a`, `pool_b`,
--     `bettors_a`, `bettors_b`, `winner`, `side`) se mantienen al día con las dos
--     primeras opciones y con la letra (a–f), por si algo las sigue leyendo.
--   · El reparto no cambia: floor(mis puntos × bote total / bote de la opción
--     ganadora). Si nadie acierta o se anula, se devuelve todo.

SET search_path TO public;

-- ═════════════════════ 1. slots ═════════════════════

CREATE TABLE IF NOT EXISTS slots (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  provider text NOT NULL DEFAULT '' CHECK (char_length(provider) <= 60),
  -- Imagen subida desde el panel al almacén propio (nunca un enlace a la web
  -- de un casino o de un proveedor).
  image_url text CHECK (image_url IS NULL OR (image_url ~ '^https://' AND char_length(image_url) <= 2000)),
  is_active boolean NOT NULL DEFAULT true,   -- las ocultas no salen al elegir
  created_at integer NOT NULL,
  updated_at integer NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_slots_name_provider
  ON slots (lower(btrim(name)), lower(btrim(provider)));

ALTER TABLE slots ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  GRANT ALL ON TABLE slots TO service_role;
EXCEPTION WHEN undefined_object THEN NULL; -- rol de Supabase ausente
END $$;

-- El slot de una predicción, tal como lo enseñan el panel y los overlays.
CREATE OR REPLACE FUNCTION prediction_slot_json(p_slot_id bigint, p_slot_bet numeric) RETURNS jsonb
LANGUAGE sql STABLE
SET search_path FROM CURRENT
AS $$
  SELECT jsonb_build_object('id', s.id, 'name', s.name, 'provider', s.provider,
                            'image', s.image_url, 'bet', p_slot_bet)
    FROM slots s WHERE s.id = p_slot_id
$$;

-- ═════════════════════ 2. predicciones del directo (0038) ═════════════════════

ALTER TABLE stream_predictions ADD COLUMN IF NOT EXISTS unit text NOT NULL DEFAULT '€';
ALTER TABLE stream_predictions ADD COLUMN IF NOT EXISTS slot_id bigint REFERENCES slots(id) ON DELETE SET NULL;
ALTER TABLE stream_predictions ADD COLUMN IF NOT EXISTS slot_bet numeric(10, 2);
DO $$ BEGIN
  ALTER TABLE stream_predictions ADD CONSTRAINT stream_predictions_unit_check CHECK (unit IN ('€', 'x'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE stream_predictions ADD CONSTRAINT stream_predictions_slot_bet_check
    CHECK (slot_bet IS NULL OR (slot_bet > 0 AND slot_bet <= 100000));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Nombre con el que se enseña a alguien en el directo: el de su chat.
CREATE OR REPLACE FUNCTION stream_display_name(p_user_id integer) RETURNS text
LANGUAGE sql STABLE
SET search_path FROM CURRENT
AS $$
  SELECT COALESCE(NULLIF(btrim(u.kick_username), ''), NULLIF(btrim(u.twitch_username), ''),
                  NULLIF(btrim(u.username), ''), 'anónimo')
    FROM users u WHERE u.id = p_user_id
$$;

-- Voto desde el chat (`!paga 350`): a la predicción de número que esté abierta.
-- Errores: NO_PREDICTION y los de stream_prediction_vote (ALREADY_VOTED…).
CREATE OR REPLACE FUNCTION stream_prediction_chat_vote(p_user_id integer, p_number numeric) RETURNS jsonb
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

  v_vote := stream_prediction_vote(v_id, p_user_id, NULL, p_number);
  RETURN v_vote || jsonb_build_object('predictionId', v_id, 'unit', v_unit, 'number', round(p_number, 2));
END $$;

-- Lo que enseña el overlay «¿Cuánto paga el bono?»: la predicción de número en
-- marcha o, durante unos segundos, la última resuelta. NULL si no hay ninguna.
CREATE OR REPLACE FUNCTION stream_prediction_overlay(p_result_seconds integer DEFAULT 60) RETURNS jsonb
LANGUAGE plpgsql STABLE
SET search_path FROM CURRENT
AS $$
DECLARE
  v_now integer := extract(epoch FROM now())::integer;
  p stream_predictions%ROWTYPE;
BEGIN
  SELECT * INTO p FROM stream_predictions
   WHERE kind = 'number'
     AND (status IN ('open', 'closed')
          OR (status = 'resolved' AND resolved_at >= v_now - GREATEST(COALESCE(p_result_seconds, 0), 0)))
   ORDER BY (status IN ('open', 'closed')) DESC, id DESC
   LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;

  RETURN jsonb_build_object(
    'id', p.id,
    'status', p.status,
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
               'id', r.id, 'name', stream_display_name(r.user_id), 'number', r.number_value
             ) ORDER BY r.id DESC), '[]'::jsonb)
        FROM (SELECT v.id, v.user_id, v.number_value FROM stream_prediction_votes v
               WHERE v.prediction_id = p.id AND v.number_value IS NOT NULL
               ORDER BY v.id DESC LIMIT 10) r
    ),
    'result', p.result_number,
    'winner', CASE WHEN p.status <> 'resolved' OR p.winner_user_id IS NULL THEN NULL ELSE jsonb_build_object(
      'name', stream_display_name(p.winner_user_id),
      'number', (SELECT v.number_value FROM stream_prediction_votes v WHERE v.id = p.winner_vote_id)) END,
    -- Los 5 más cerca del resultado (mismo criterio que al pagar: empate = quien votó antes).
    'closest', CASE WHEN p.status <> 'resolved' OR p.result_number IS NULL THEN '[]'::jsonb ELSE (
      SELECT COALESCE(jsonb_agg(jsonb_build_object('name', stream_display_name(c.user_id), 'number', c.number_value)
                                ORDER BY c.distance, c.id), '[]'::jsonb)
        FROM (SELECT v.id, v.user_id, v.number_value, abs(v.number_value - p.result_number) AS distance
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

-- Las dos lecturas de antes, con la unidad y el slot añadidos.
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
BEGIN
  SELECT * INTO p FROM stream_predictions
   WHERE status IN ('open', 'closed')
      OR (status = 'resolved' AND resolved_at >= v_now - GREATEST(COALESCE(p_resolved_window_seconds, 0), 0))
   ORDER BY (status IN ('open', 'closed')) DESC, id DESC
   LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;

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
    'status', p.status,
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

-- ═════════════════════ 3. Classic: de 2 a 6 opciones ═════════════════════

-- ───────────────────── columnas nuevas y datos de antes ─────────────────────

ALTER TABLE classic_prediction_templates ADD COLUMN IF NOT EXISTS options jsonb;
UPDATE classic_prediction_templates SET options = jsonb_build_array(option_a, option_b) WHERE options IS NULL;
ALTER TABLE classic_prediction_templates ALTER COLUMN options SET NOT NULL;

ALTER TABLE classic_predictions ADD COLUMN IF NOT EXISTS options jsonb;
ALTER TABLE classic_predictions ADD COLUMN IF NOT EXISTS pools jsonb;
ALTER TABLE classic_predictions ADD COLUMN IF NOT EXISTS bettors jsonb;
ALTER TABLE classic_predictions ADD COLUMN IF NOT EXISTS winner_index smallint;
ALTER TABLE classic_predictions ADD COLUMN IF NOT EXISTS slot_id bigint REFERENCES slots(id) ON DELETE SET NULL;
ALTER TABLE classic_predictions ADD COLUMN IF NOT EXISTS slot_bet numeric(10, 2);

-- a → 0, b → 1; pool_a / pool_b → posiciones 0 y 1.
UPDATE classic_predictions
   SET options = jsonb_build_array(option_a, option_b),
       pools = jsonb_build_array(pool_a, pool_b),
       bettors = jsonb_build_array(bettors_a, bettors_b),
       winner_index = CASE winner WHEN 'a' THEN 0 WHEN 'b' THEN 1 END
 WHERE options IS NULL;
ALTER TABLE classic_predictions ALTER COLUMN options SET NOT NULL;
ALTER TABLE classic_predictions ALTER COLUMN pools SET NOT NULL;
ALTER TABLE classic_predictions ALTER COLUMN bettors SET NOT NULL;

ALTER TABLE classic_predictions DROP CONSTRAINT IF EXISTS classic_predictions_winner_check;
ALTER TABLE classic_predictions
  ADD CONSTRAINT classic_predictions_winner_check CHECK (winner IN ('a', 'b', 'c', 'd', 'e', 'f'));
DO $$ BEGIN
  ALTER TABLE classic_predictions ADD CONSTRAINT classic_predictions_winner_index_check
    CHECK (winner_index IS NULL OR (winner_index >= 0 AND winner_index < jsonb_array_length(options)));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE classic_predictions ADD CONSTRAINT classic_predictions_options_check
    CHECK (jsonb_typeof(options) = 'array' AND jsonb_array_length(options) BETWEEN 2 AND 6
           AND jsonb_array_length(pools) = jsonb_array_length(options)
           AND jsonb_array_length(bettors) = jsonb_array_length(options));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE classic_predictions ADD CONSTRAINT classic_predictions_slot_bet_check
    CHECK (slot_bet IS NULL OR (slot_bet > 0 AND slot_bet <= 100000));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE classic_prediction_bets ADD COLUMN IF NOT EXISTS option_index smallint;
UPDATE classic_prediction_bets SET option_index = ascii(side) - 97 WHERE option_index IS NULL;
ALTER TABLE classic_prediction_bets ALTER COLUMN option_index SET NOT NULL;
ALTER TABLE classic_prediction_bets DROP CONSTRAINT IF EXISTS classic_prediction_bets_side_check;
ALTER TABLE classic_prediction_bets
  ADD CONSTRAINT classic_prediction_bets_side_check CHECK (side IN ('a', 'b', 'c', 'd', 'e', 'f'));
DO $$ BEGIN
  ALTER TABLE classic_prediction_bets ADD CONSTRAINT classic_prediction_bets_option_index_check
    CHECK (option_index BETWEEN 0 AND 5 AND side = chr(97 + option_index));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ───────────────────── ayudas ─────────────────────

-- Limpia y comprueba la lista de opciones: de 2 a 6 textos de 1 a 40
-- caracteres, sin repetir. Devuelve la lista ya recortada.
CREATE OR REPLACE FUNCTION classic_prediction_clean_options(p_options jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE
AS $$
DECLARE
  v_options jsonb;
BEGIN
  IF p_options IS NULL OR jsonb_typeof(p_options) <> 'array'
     OR jsonb_array_length(p_options) < 2 OR jsonb_array_length(p_options) > 6
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_options) AS e(value) WHERE jsonb_typeof(e.value) <> 'string') THEN
    RAISE EXCEPTION 'INVALID_PREDICTION';
  END IF;

  SELECT jsonb_agg(btrim(o.value) ORDER BY o.ord) INTO v_options
    FROM jsonb_array_elements_text(p_options) WITH ORDINALITY AS o(value, ord);

  IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(v_options) AS o(value)
              WHERE char_length(o.value) < 1 OR char_length(o.value) > 40)
     OR (SELECT count(DISTINCT lower(o.value)) FROM jsonb_array_elements_text(v_options) AS o(value))
        <> jsonb_array_length(v_options) THEN
    RAISE EXCEPTION 'INVALID_PREDICTION';
  END IF;
  RETURN v_options;
END $$;

CREATE OR REPLACE FUNCTION classic_prediction_check_limits(p_title text, p_min_bet integer, p_max_bet integer)
RETURNS void
LANGUAGE plpgsql IMMUTABLE
AS $$
BEGIN
  IF char_length(btrim(COALESCE(p_title, ''))) < 3 OR char_length(btrim(p_title)) > 200
     OR p_min_bet IS NULL OR p_max_bet IS NULL
     OR p_min_bet < 1 OR p_max_bet < p_min_bet OR p_max_bet > 100000000 THEN
    RAISE EXCEPTION 'INVALID_PREDICTION';
  END IF;
END $$;

-- Una lista de ceros del mismo largo que las opciones.
CREATE OR REPLACE FUNCTION classic_prediction_zeros(p_options jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE
AS $$
  SELECT jsonb_agg(0) FROM generate_series(1, jsonb_array_length(p_options))
$$;

-- Suma `p_delta` a la posición `p_index` de una lista de números.
CREATE OR REPLACE FUNCTION classic_prediction_bump(p_list jsonb, p_index integer, p_delta bigint) RETURNS jsonb
LANGUAGE sql IMMUTABLE
AS $$
  SELECT jsonb_set(p_list, ARRAY[p_index::text], to_jsonb(COALESCE((p_list ->> p_index)::bigint, 0) + p_delta))
$$;

CREATE OR REPLACE FUNCTION classic_prediction_sum(p_list jsonb) RETURNS bigint
LANGUAGE sql IMMUTABLE
AS $$
  SELECT COALESCE(sum(v.value::bigint), 0)::bigint FROM jsonb_array_elements_text(p_list) AS v(value)
$$;

-- ───────────────────── plantillas ─────────────────────

CREATE OR REPLACE FUNCTION classic_prediction_template_save_options(
  p_id bigint,
  p_title text, p_options jsonb,
  p_min_bet integer, p_max_bet integer,
  p_is_active boolean, p_sort_order integer DEFAULT 0
) RETURNS bigint
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $$
DECLARE
  v_now integer := extract(epoch FROM now())::integer;
  v_options jsonb := classic_prediction_clean_options(p_options);
  v_id bigint;
BEGIN
  PERFORM classic_prediction_check_limits(p_title, p_min_bet, p_max_bet);

  IF p_id IS NULL THEN
    IF (SELECT count(*) FROM classic_prediction_templates) >= 20 THEN
      RAISE EXCEPTION 'TOO_MANY_TEMPLATES';
    END IF;
    INSERT INTO classic_prediction_templates
      (title, options, option_a, option_b, min_bet, max_bet, is_active, sort_order, created_at, updated_at)
    VALUES
      (btrim(p_title), v_options, v_options ->> 0, v_options ->> 1, p_min_bet, p_max_bet,
       COALESCE(p_is_active, true), COALESCE(p_sort_order, 0), v_now, v_now)
    RETURNING id INTO v_id;
  ELSE
    UPDATE classic_prediction_templates
       SET title = btrim(p_title), options = v_options,
           option_a = v_options ->> 0, option_b = v_options ->> 1,
           min_bet = p_min_bet, max_bet = p_max_bet,
           is_active = COALESCE(p_is_active, is_active),
           sort_order = COALESCE(p_sort_order, sort_order),
           updated_at = v_now
     WHERE id = p_id
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'TEMPLATE_NOT_FOUND'; END IF;
  END IF;
  RETURN v_id;
END $$;

-- La llamada de antes (dos opciones) sigue valiendo.
CREATE OR REPLACE FUNCTION classic_prediction_template_save(
  p_id bigint,
  p_title text, p_option_a text, p_option_b text,
  p_min_bet integer, p_max_bet integer,
  p_is_active boolean, p_sort_order integer DEFAULT 0
) RETURNS bigint
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $$
BEGIN
  RETURN classic_prediction_template_save_options(
    p_id, p_title, jsonb_build_array(p_option_a, p_option_b), p_min_bet, p_max_bet, p_is_active, p_sort_order);
END $$;

CREATE OR REPLACE FUNCTION classic_prediction_sync() RETURNS integer
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $$
DECLARE
  v_now integer := extract(epoch FROM now())::integer;
  v_day date := classic_prediction_live_day();
  v_count integer := 0;
BEGIN
  IF v_day IS NULL THEN RETURN 0; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM classic_prediction_templates t
     WHERE t.is_active
       AND NOT EXISTS (SELECT 1 FROM classic_predictions p WHERE p.template_id = t.id AND p.live_day = v_day)
  ) THEN
    RETURN 0;
  END IF;

  INSERT INTO classic_predictions
    (template_id, live_day, title, options, pools, bettors, option_a, option_b,
     lock_mode, min_bet, max_bet, created_by, created_at)
  SELECT t.id, v_day, t.title, t.options, classic_prediction_zeros(t.options), classic_prediction_zeros(t.options),
         t.options ->> 0, t.options ->> 1, 'stream', t.min_bet, t.max_bet, 'auto', v_now
    FROM classic_prediction_templates t
   WHERE t.is_active
   ORDER BY t.sort_order, t.id
  ON CONFLICT (template_id, live_day) WHERE template_id IS NOT NULL DO NOTHING;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END $$;

-- ───────────────────── abrir a mano ─────────────────────

CREATE OR REPLACE FUNCTION classic_prediction_create_options(
  p_title text, p_options jsonb,
  p_lock_mode text, p_seconds integer,
  p_min_bet integer, p_max_bet integer,
  p_admin text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $$
DECLARE
  v_now integer := extract(epoch FROM now())::integer;
  v_options jsonb := classic_prediction_clean_options(p_options);
  v_day date := NULL;
  v_locks integer := NULL;
  v_id bigint;
BEGIN
  PERFORM classic_prediction_check_limits(p_title, p_min_bet, p_max_bet);

  IF p_lock_mode = 'timer' THEN
    IF p_seconds IS NULL OR p_seconds < 10 OR p_seconds > 86400 THEN
      RAISE EXCEPTION 'INVALID_PREDICTION';
    END IF;
    v_locks := v_now + p_seconds;
  ELSIF p_lock_mode = 'stream' THEN
    v_day := classic_prediction_live_day();
    IF v_day IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'NOT_LIVE');
    END IF;
  ELSIF p_lock_mode IS DISTINCT FROM 'manual' THEN
    RAISE EXCEPTION 'INVALID_PREDICTION';
  END IF;

  IF (SELECT count(*) FROM classic_predictions WHERE status IN ('open', 'locked')) >= 20 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'TOO_MANY_ACTIVE');
  END IF;

  INSERT INTO classic_predictions
    (live_day, title, options, pools, bettors, option_a, option_b,
     lock_mode, locks_at, min_bet, max_bet, created_by, created_at)
  VALUES
    (v_day, btrim(p_title), v_options, classic_prediction_zeros(v_options), classic_prediction_zeros(v_options),
     v_options ->> 0, v_options ->> 1, p_lock_mode, v_locks, p_min_bet, p_max_bet, p_admin, v_now)
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('ok', true, 'id', v_id);
END $$;

CREATE OR REPLACE FUNCTION classic_prediction_create(
  p_title text, p_option_a text, p_option_b text,
  p_lock_mode text, p_seconds integer,
  p_min_bet integer, p_max_bet integer,
  p_admin text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $$
BEGIN
  RETURN classic_prediction_create_options(
    p_title, jsonb_build_array(p_option_a, p_option_b), p_lock_mode, p_seconds, p_min_bet, p_max_bet, p_admin);
END $$;

-- ───────────────────── jugar puntos ─────────────────────

-- Pone puntos a la opción `p_option` (0 = A … 5 = F). La primera vez fija la
-- opción; después solo se puede añadir a la misma. Con `p_all` se pone todo el
-- saldo (como mucho, lo que quepa hasta el máximo) y `p_amount` se ignora.
-- `p_request_id` hace la llamada repetible: la misma petición solo cobra una vez.
-- Errores: PREDICTION_NOT_FOUND, PREDICTION_CLOSED, INVALID_BET, SIDE_LOCKED,
-- BET_OUT_OF_RANGE (DETAIL = mínimo:máximo que aún puede poner), USER_NOT_FOUND
-- y, de points_move, USER_BANNED e INSUFFICIENT_POINTS.
CREATE OR REPLACE FUNCTION classic_prediction_bet_option(
  p_user_id integer,
  p_prediction_id bigint,
  p_option integer,
  p_amount integer,
  p_request_id text,
  p_all boolean DEFAULT false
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

-- La llamada de antes (lado 'a' o 'b') sigue valiendo.
CREATE OR REPLACE FUNCTION classic_prediction_bet(
  p_user_id integer,
  p_prediction_id bigint,
  p_side text,
  p_amount integer,
  p_request_id text
) RETURNS jsonb
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $$
BEGIN
  IF p_side IS NULL OR p_side NOT IN ('a', 'b') THEN RAISE EXCEPTION 'INVALID_BET'; END IF;
  RETURN classic_prediction_bet_option(p_user_id, p_prediction_id, ascii(p_side) - 97, p_amount, p_request_id, false);
END $$;

-- Jugada desde el chat (`!bet A 500`, `!bet A all`): a la última predicción
-- abierta en la que aún se pueda jugar. Error propio: NO_PREDICTION.
CREATE OR REPLACE FUNCTION classic_prediction_chat_bet(
  p_user_id integer,
  p_option integer,
  p_amount integer,
  p_request_id text,
  p_all boolean DEFAULT false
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

  RETURN classic_prediction_bet_option(p_user_id, v_id, p_option, p_amount, p_request_id, p_all);
END $$;

-- ───────────────────── dar el resultado y pagar ─────────────────────

-- El admin dice qué opción ha ganado (su posición). Reparte el bote entero
-- entre los que la eligieron, en proporción a lo que puso cada uno:
--     cobro = floor(mis puntos × bote total / bote de la opción ganadora)
-- Si nadie la eligió, se devuelve todo. Si se abrió en un mes y se resuelve en
-- otro, se anula y se devuelve. Repetir la llamada no paga dos veces.
CREATE OR REPLACE FUNCTION classic_prediction_resolve_option(
  p_prediction_id bigint, p_winner integer, p_admin text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $$
DECLARE
  v_now integer := extract(epoch FROM now())::integer;
  p classic_predictions%ROWTYPE;
  r record;
  v_total bigint;
  v_win_pool bigint;
  v_payout bigint;
  v_paid bigint := 0;
  v_winners integer := 0;
BEGIN
  IF p_winner IS NULL OR p_winner < 0 OR p_winner > 5 THEN
    RAISE EXCEPTION 'INVALID_RESULT';
  END IF;

  SELECT * INTO p FROM classic_predictions WHERE id = p_prediction_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PREDICTION_NOT_FOUND'; END IF;
  IF p.status = 'resolved' THEN
    RETURN jsonb_build_object('ok', true, 'duplicate', true, 'winner', p.winner, 'winnerIndex', p.winner_index,
      'paid', p.paid_total, 'refunded', p.refunded, 'total', classic_prediction_sum(p.pools),
      'winners', (SELECT count(*) FROM classic_prediction_bets WHERE prediction_id = p.id AND status = 'won'));
  END IF;
  IF p.status = 'cancelled' THEN RAISE EXCEPTION 'PREDICTION_FINISHED'; END IF;
  IF p_winner >= jsonb_array_length(p.options) THEN RAISE EXCEPTION 'INVALID_RESULT'; END IF;

  IF ad_month(p.created_at) <> ad_month(v_now) THEN
    PERFORM classic_prediction_refund_all(p.id, 'month_changed', p_admin);
    RETURN jsonb_build_object('ok', true, 'duplicate', false, 'winner', NULL, 'winnerIndex', NULL,
      'paid', 0, 'refunded', true, 'cancelled', true);
  END IF;

  v_total := classic_prediction_sum(p.pools);
  v_win_pool := COALESCE((p.pools ->> p_winner)::bigint, 0);

  IF v_win_pool <= 0 THEN
    -- Nadie eligió la opción ganadora: cada uno recupera lo suyo.
    FOR r IN
      SELECT user_id, amount FROM classic_prediction_bets
       WHERE prediction_id = p.id AND status = 'active' ORDER BY user_id
    LOOP
      PERFORM points_move(r.user_id, r.amount, 'refund', 'prediction_refund', 'classic_prediction',
                          p.id::text, 'cpred:' || p.id || ':' || r.user_id || ':refund',
                          jsonb_build_object('reason', 'no_winners'));
      UPDATE classic_prediction_bets
         SET status = 'refunded', payout = r.amount, updated_at = v_now
       WHERE prediction_id = p.id AND user_id = r.user_id;
    END LOOP;
  ELSE
    FOR r IN
      SELECT user_id, side, option_index, amount FROM classic_prediction_bets
       WHERE prediction_id = p.id AND status = 'active' ORDER BY user_id
    LOOP
      IF r.option_index = p_winner THEN
        -- floor(mis puntos × bote total / bote ganador): como mínimo lo que puso.
        v_payout := div(r.amount::numeric * v_total, v_win_pool::numeric)::bigint;
        IF v_payout > 2147483647 THEN RAISE EXCEPTION 'PAYOUT_TOO_LARGE'; END IF;
        PERFORM points_move(r.user_id, v_payout::integer, 'credit', 'prediction_payout', 'classic_prediction',
                            p.id::text, 'cpred:' || p.id || ':' || r.user_id || ':payout',
                            jsonb_build_object('side', r.side, 'option', r.option_index, 'bet', r.amount));
        UPDATE classic_prediction_bets
           SET status = 'won', payout = v_payout::integer, updated_at = v_now
         WHERE prediction_id = p.id AND user_id = r.user_id;
        v_paid := v_paid + v_payout;
        v_winners := v_winners + 1;
      ELSE
        UPDATE classic_prediction_bets
           SET status = 'lost', payout = 0, updated_at = v_now
         WHERE prediction_id = p.id AND user_id = r.user_id;
      END IF;
    END LOOP;
  END IF;

  UPDATE classic_predictions
     SET status = 'resolved', winner_index = p_winner, winner = chr(97 + p_winner), paid_total = v_paid,
         refunded = (v_win_pool <= 0), closed_by = p_admin,
         locked_at = COALESCE(locked_at, v_now), resolved_at = v_now
   WHERE id = p.id;

  RETURN jsonb_build_object('ok', true, 'duplicate', false, 'winner', chr(97 + p_winner), 'winnerIndex', p_winner,
    'paid', v_paid, 'winners', v_winners, 'refunded', v_win_pool <= 0, 'total', v_total);
END $$;

CREATE OR REPLACE FUNCTION classic_prediction_resolve(
  p_prediction_id bigint, p_winner text, p_admin text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $$
BEGIN
  IF p_winner IS NULL OR p_winner NOT IN ('a', 'b') THEN RAISE EXCEPTION 'INVALID_RESULT'; END IF;
  RETURN classic_prediction_resolve_option(p_prediction_id, ascii(p_winner) - 97, p_admin);
END $$;

-- ───────────────────── lecturas ─────────────────────

-- Una predicción en JSON. Lo nuevo: `options` (una ficha por opción, con su
-- texto, sus puntos y su gente), `winnerIndex` y `slot`. Lo de antes
-- (optionA/B, poolA/B, bettorsA/B, winner con letra) se sigue mandando.
CREATE OR REPLACE FUNCTION classic_prediction_json(p classic_predictions, p_now integer, p_live_day date)
RETURNS jsonb
LANGUAGE sql STABLE
AS $$
  SELECT jsonb_build_object(
    'id', p.id,
    'title', p.title,
    'optionA', p.option_a,
    'optionB', p.option_b,
    'lockMode', p.lock_mode,
    'locksAt', p.locks_at,
    'status', p.status,
    'votable', classic_prediction_votable(p.status, p.lock_mode, p.locks_at, p.live_day, p_now, p_live_day),
    'winner', p.winner,
    'minBet', p.min_bet,
    'maxBet', p.max_bet,
    'poolA', p.pool_a,
    'poolB', p.pool_b,
    'bettorsA', p.bettors_a,
    'bettorsB', p.bettors_b,
    'paidTotal', p.paid_total,
    'refunded', p.refunded,
    'cancelReason', p.cancel_reason,
    'fromTemplate', p.template_id IS NOT NULL,
    'createdAt', p.created_at,
    'resolvedAt', p.resolved_at,
    'cancelledAt', p.cancelled_at
  ) || jsonb_build_object(
    'options', (
      SELECT jsonb_agg(jsonb_build_object(
               'text', o.value,
               'pool', COALESCE((p.pools ->> (o.ord - 1)::integer)::bigint, 0),
               'bettors', COALESCE((p.bettors ->> (o.ord - 1)::integer)::integer, 0)
             ) ORDER BY o.ord)
        FROM jsonb_array_elements_text(p.options) WITH ORDINALITY AS o(value, ord)
    ),
    'winnerIndex', p.winner_index,
    'slot', public.prediction_slot_json(p.slot_id, p.slot_bet)
  )
$$;

CREATE OR REPLACE FUNCTION classic_prediction_user_list(
  p_user_id integer, p_finished_window_seconds integer DEFAULT 1800
) RETURNS jsonb
LANGUAGE plpgsql STABLE
SET search_path FROM CURRENT
AS $$
DECLARE
  v_now integer := extract(epoch FROM now())::integer;
  v_day date := classic_prediction_live_day();
  v_window integer := GREATEST(COALESCE(p_finished_window_seconds, 0), 0);
  v_items jsonb;
BEGIN
  SELECT COALESCE(jsonb_agg(item ORDER BY active DESC, id DESC), '[]'::jsonb) INTO v_items
    FROM (
      SELECT p.id,
             p.status IN ('open', 'locked') AS active,
             classic_prediction_json(p, v_now, v_day) || jsonb_build_object(
               'myBet', (SELECT jsonb_build_object('side', b.side, 'option', b.option_index, 'amount', b.amount,
                                                   'payout', b.payout, 'status', b.status)
                           FROM classic_prediction_bets b
                          WHERE b.prediction_id = p.id AND b.user_id = p_user_id)
             ) AS item
        FROM classic_predictions p
       WHERE p.status IN ('open', 'locked')
          OR (p.status = 'resolved' AND p.resolved_at >= v_now - v_window)
          OR (p.status = 'cancelled' AND p.cancelled_at >= v_now - v_window
              AND EXISTS (SELECT 1 FROM classic_prediction_bets b
                           WHERE b.prediction_id = p.id AND b.user_id = p_user_id))
       ORDER BY p.id DESC
       LIMIT 30
    ) rows;

  RETURN jsonb_build_object('now', v_now, 'live', v_day IS NOT NULL, 'items', v_items);
END $$;

CREATE OR REPLACE FUNCTION classic_prediction_admin_list(p_limit integer DEFAULT 40) RETURNS jsonb
LANGUAGE plpgsql STABLE
SET search_path FROM CURRENT
AS $$
DECLARE
  v_now integer := extract(epoch FROM now())::integer;
  v_day date := classic_prediction_live_day();
BEGIN
  RETURN jsonb_build_object(
    'now', v_now,
    'live', v_day IS NOT NULL,
    'templates', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'id', t.id, 'title', t.title, 'optionA', t.option_a, 'optionB', t.option_b, 'options', t.options,
               'minBet', t.min_bet, 'maxBet', t.max_bet, 'isActive', t.is_active, 'sortOrder', t.sort_order
             ) ORDER BY t.sort_order, t.id), '[]'::jsonb)
        FROM classic_prediction_templates t
    ),
    'items', (
      SELECT COALESCE(jsonb_agg(classic_prediction_json(p, v_now, v_day) || jsonb_build_object(
               'createdBy', p.created_by, 'closedBy', p.closed_by, 'lockedAt', p.locked_at
             ) ORDER BY (p.status IN ('open', 'locked')) DESC, p.id DESC), '[]'::jsonb)
        FROM (
          SELECT * FROM classic_predictions
           ORDER BY (status IN ('open', 'locked')) DESC, id DESC
           LIMIT LEAST(GREATEST(COALESCE(p_limit, 40), 1), 100)
        ) p
    )
  );
END $$;

-- Lo que enseña el overlay de apuestas: la predicción en la que se puede jugar
-- ahora; si no hay, la última resuelta hace unos segundos; si no, la que esté
-- cerrada esperando resultado. NULL si no hay ninguna. Es la misma a la que va
-- `!bet` (si hay varias abiertas, cuenta la última que se abrió).
CREATE OR REPLACE FUNCTION classic_prediction_overlay(p_result_seconds integer DEFAULT 60) RETURNS jsonb
LANGUAGE plpgsql STABLE
SET search_path FROM CURRENT
AS $$
DECLARE
  v_now integer := extract(epoch FROM now())::integer;
  v_day date := classic_prediction_live_day();
  p classic_predictions%ROWTYPE;
BEGIN
  SELECT c.* INTO p FROM classic_predictions c
   WHERE c.status IN ('open', 'locked')
      OR (c.status = 'resolved' AND c.resolved_at >= v_now - GREATEST(COALESCE(p_result_seconds, 0), 0))
   ORDER BY classic_prediction_votable(c.status, c.lock_mode, c.locks_at, c.live_day, v_now, v_day) DESC,
            (c.status = 'resolved') DESC,
            c.id DESC
   LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN classic_prediction_json(p, v_now, v_day) || jsonb_build_object('now', v_now);
END $$;

-- ═════════════════════ permisos ═════════════════════

-- Solo las ejecuta el servidor (service_role): mueven puntos.
DO $$
DECLARE
  fn text;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'prediction_slot_json(bigint, numeric)',
    'stream_display_name(integer)',
    'stream_prediction_chat_vote(integer, numeric)',
    'stream_prediction_overlay(integer)',
    'stream_prediction_current(integer, integer)',
    'stream_prediction_admin_list(integer)',
    'classic_prediction_clean_options(jsonb)',
    'classic_prediction_check_limits(text, integer, integer)',
    'classic_prediction_zeros(jsonb)',
    'classic_prediction_bump(jsonb, integer, bigint)',
    'classic_prediction_sum(jsonb)',
    'classic_prediction_template_save_options(bigint, text, jsonb, integer, integer, boolean, integer)',
    'classic_prediction_template_save(bigint, text, text, text, integer, integer, boolean, integer)',
    'classic_prediction_sync()',
    'classic_prediction_create_options(text, jsonb, text, integer, integer, integer, text)',
    'classic_prediction_create(text, text, text, text, integer, integer, integer, text)',
    'classic_prediction_bet_option(integer, bigint, integer, integer, text, boolean)',
    'classic_prediction_bet(integer, bigint, text, integer, text)',
    'classic_prediction_chat_bet(integer, integer, integer, text, boolean)',
    'classic_prediction_resolve_option(bigint, integer, text)',
    'classic_prediction_resolve(bigint, text, text)',
    'classic_prediction_json(classic_predictions, integer, date)',
    'classic_prediction_user_list(integer, integer)',
    'classic_prediction_admin_list(integer)',
    'classic_prediction_overlay(integer)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', fn);
    BEGIN
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM anon, authenticated', fn);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn);
    EXCEPTION WHEN undefined_object THEN NULL; -- roles de Supabase ausentes
    END;
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
