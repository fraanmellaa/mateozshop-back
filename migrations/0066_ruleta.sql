-- 0066 · Ruleta (minijuego de la extensión), 4 dic 2026.
--
-- Aplicar a mano en el SQL editor de Supabase, DESPUÉS de la 0029 y la 0040
-- (y de la 0065 de la leaderboard, que ya cuenta roulette_bet/roulette_payout).
-- Se puede ejecutar más de una vez. No toca datos.
--
--   · games_settle acepta también p_game = 'roulette' (antes solo 'plinko').
--     Misma función que la de la 0029; solo cambia esa comprobación. La ruleta
--     liquida una fila por tirada en game_rounds (game = 'roulette') y mueve
--     puntos con los kinds roulette_bet y roulette_payout.
--   · admin_stats cuenta roulette_bet / roulette_payout en los juegos
--     (games_bet / games_back). Misma función que la de la 0040 con esos dos
--     kinds añadidos.
-- OJO: si se vuelve a ejecutar la 0029 o la 0040, hay que volver a ejecutar esta.

SET search_path TO public;

CREATE OR REPLACE FUNCTION games_settle(
  p_user_id integer,
  p_game text,
  p_request_id text,
  p_server_seed_hash text,
  p_client_seed text,
  p_rounds jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $$
DECLARE
  v_banned boolean;
  v_adult integer;
  v_n integer;
  v_bet integer;
  v_payout integer;
  v_balance integer;
  v_ids jsonb;
  v_now integer := extract(epoch FROM now())::integer;
BEGIN
  IF p_game IS NULL OR p_game NOT IN ('plinko', 'roulette') THEN
    RAISE EXCEPTION 'INVALID_GAME';
  END IF;
  IF p_request_id IS NULL OR p_server_seed_hash IS NULL OR p_client_seed IS NULL THEN
    RAISE EXCEPTION 'INVALID_REQUEST';
  END IF;
  IF p_rounds IS NULL OR jsonb_typeof(p_rounds) <> 'array' OR jsonb_array_length(p_rounds) < 1
     OR jsonb_array_length(p_rounds) > 100 THEN
    RAISE EXCEPTION 'INVALID_COUNT';
  END IF;

  -- Bloqueo del usuario: sus peticiones se serializan.
  SELECT COALESCE(is_banned, false), adult_confirmed_at INTO v_banned, v_adult
    FROM users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'USER_NOT_FOUND';
  END IF;
  IF v_banned THEN
    RAISE EXCEPTION 'USER_BANNED';
  END IF;
  IF v_adult IS NULL THEN
    RAISE EXCEPTION 'ADULT_REQUIRED';
  END IF;

  -- Los totales salen de las filas, no de parámetros aparte.
  SELECT count(*), COALESCE(sum((r ->> 'bet')::integer), 0), COALESCE(sum((r ->> 'payout')::integer), 0)
    INTO v_n, v_bet, v_payout
    FROM jsonb_array_elements(p_rounds) r;
  IF v_bet <= 0 OR v_payout < 0 OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_rounds) r
     WHERE (r ->> 'bet')::integer <= 0 OR (r ->> 'payout')::integer < 0 OR (r ->> 'nonce') IS NULL
  ) THEN
    RAISE EXCEPTION 'INVALID_AMOUNT';
  END IF;

  v_balance := points_move(
    p_user_id, v_bet, 'debit', p_game || '_bet', 'game_request', p_request_id,
    'game:' || p_request_id || ':bet', jsonb_build_object('rounds', v_n)
  );

  IF v_payout > 0 THEN
    v_balance := points_move(
      p_user_id, v_payout, 'credit', p_game || '_payout', 'game_request', p_request_id,
      'game:' || p_request_id || ':payout', jsonb_build_object('rounds', v_n)
    );
  END IF;

  WITH ins AS (
    INSERT INTO game_rounds
      (user_id, game, bet, status, state, payout, version, created_at, updated_at, finished_at,
       server_seed_hash, client_seed, nonce, result, request_id)
    SELECT p_user_id, p_game, (r ->> 'bet')::integer,
           CASE WHEN (r ->> 'payout')::integer > 0 THEN 'won' ELSE 'lost' END,
           '{}'::jsonb, (r ->> 'payout')::integer, 0, v_now, v_now, v_now,
           p_server_seed_hash, p_client_seed, (r ->> 'nonce')::bigint, r -> 'result', p_request_id
      FROM jsonb_array_elements(p_rounds) r
    RETURNING id, nonce
  )
  SELECT jsonb_agg(id ORDER BY nonce) INTO v_ids FROM ins;

  RETURN jsonb_build_object(
    'balance', v_balance,
    'round_ids', v_ids,
    'total_bet', v_bet,
    'total_payout', v_payout
  );
END $$;

CREATE OR REPLACE FUNCTION admin_stats(p_unit text DEFAULT 'week', p_periods integer DEFAULT 12)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SET search_path FROM CURRENT
AS $$
DECLARE
  v_unit text := CASE WHEN p_unit = 'month' THEN 'month' ELSE 'week' END;
  v_n integer := LEAST(GREATEST(COALESCE(p_periods, 12), 1), 60);
  v_step interval := CASE WHEN p_unit = 'month' THEN interval '1 month' ELSE interval '1 week' END;
  v_last timestamp := date_trunc(v_unit, now() AT TIME ZONE 'Europe/Andorra');
  v_first timestamp;
  v_from integer;
  v_periods jsonb;
  v_sold jsonb;
BEGIN
  v_first := v_last - (v_n - 1) * v_step;
  v_from := extract(epoch FROM (v_first AT TIME ZONE 'Europe/Andorra'))::integer;

  WITH periods AS (
    SELECT g::date AS start, (g + v_step)::date AS next_start
      FROM generate_series(v_first, v_last, v_step) g
  ),
  tx AS (
    SELECT date_trunc(v_unit, to_timestamp(pt.created_at) AT TIME ZONE 'Europe/Andorra')::date AS start,
           CASE
             WHEN pt.kind = 'watch' THEN 'watch'
             WHEN pt.kind IN ('streak', 'streak_week', 'streak_box') THEN 'streak'
             WHEN pt.kind = 'bigwin' OR (pt.kind = 'rain' AND re.kind = 'bigwin') THEN 'bigwin'
             WHEN pt.kind = 'maxwin' OR (pt.kind = 'rain' AND re.kind = 'maxwin') THEN 'maxwin'
             WHEN pt.kind = 'rain' THEN 'rain'
             WHEN pt.kind = 'prediction' THEN 'prediction'
             WHEN pt.kind = 'daily_box' THEN 'daily_box'
             WHEN pt.kind = 'leaderboard_bonus' OR pt.kind LIKE 'tiktok%' THEN 'ranking'
             WHEN pt.kind IN ('giveaway_ticket', 'giveaway_refund') THEN 'tickets'
             WHEN pt.kind = 'loot_box_open' THEN 'boxes_paid'
             WHEN pt.kind = 'loot_box_prize' THEN 'boxes_back'
             WHEN pt.kind IN ('crash_bet', 'plinko_bet', 'mines_bet', 'roulette_bet', 'crash_refund', 'mines_refund') THEN 'games_bet'
             WHEN pt.kind IN ('crash_payout', 'plinko_payout', 'mines_payout', 'roulette_payout') THEN 'games_back'
             WHEN pt.kind IN ('bid_hold', 'bid_refund', 'product_redeem', 'order_refund') THEN 'shop_ledger'
             WHEN pt.kind IN ('monthly_reset', 'admin_reset') OR pt.op = 'reset' THEN 'reset'
             ELSE 'other'
           END AS bucket,
           sum(pt.amount)::bigint AS points
      FROM point_transactions pt
      LEFT JOIN rain_events re
        ON pt.kind = 'rain' AND pt.ref_type = 'rain_event' AND re.id::text = pt.ref_id
     WHERE pt.created_at >= v_from
     GROUP BY 1, 2
  ),
  sold AS (
    SELECT date_trunc(v_unit, to_timestamp(o.created_at) AT TIME ZONE 'Europe/Andorra')::date AS start,
           o.id, o.user_id, o.total, o.created_at,
           COALESCE(o.currency, 'points') AS currency,
           pr.name AS product, pr.price AS start_price
      FROM orders o
      JOIN products pr ON pr.id = o.product_id
     WHERE o.created_at >= v_from AND o.status <> 2
  ),
  listed AS (
    -- Premios dados de alta en el periodo, en unidades: las que quedan más las ya vendidas.
    SELECT date_trunc(v_unit, to_timestamp(pr.created_at) AT TIME ZONE 'Europe/Andorra')::date AS start,
           count(*)::integer AS products,
           sum(GREATEST(pr.stock, 0) + (SELECT count(*) FROM orders o WHERE o.product_id = pr.id AND o.status <> 2))::integer AS units
      FROM products pr
     WHERE pr.created_at >= v_from
     GROUP BY 1
  ),
  winners AS (
    -- Personas con algún premio: pedidos de la tienda (sin cancelados) y sorteos ganados.
    SELECT start, user_id FROM sold
    UNION
    SELECT date_trunc(v_unit, to_timestamp(COALESCE(g.drawn_at, g.end_at)) AT TIME ZONE 'Europe/Andorra')::date, g.winner
      FROM giveaways g
     WHERE g.winner IS NOT NULL AND COALESCE(g.drawn_at, g.end_at) >= v_from
  )
  SELECT jsonb_agg(
           jsonb_build_object(
             'start', p.start,
             'end', (p.next_start - 1),
             'earned', jsonb_build_object(
               'watch', COALESCE((SELECT points FROM tx WHERE tx.start = p.start AND bucket = 'watch'), 0),
               'streak', COALESCE((SELECT points FROM tx WHERE tx.start = p.start AND bucket = 'streak'), 0),
               'rain', COALESCE((SELECT points FROM tx WHERE tx.start = p.start AND bucket = 'rain'), 0),
               'bigwin', COALESCE((SELECT points FROM tx WHERE tx.start = p.start AND bucket = 'bigwin'), 0),
               'maxwin', COALESCE((SELECT points FROM tx WHERE tx.start = p.start AND bucket = 'maxwin'), 0),
               'prediction', COALESCE((SELECT points FROM tx WHERE tx.start = p.start AND bucket = 'prediction'), 0),
               'daily_box', COALESCE((SELECT points FROM tx WHERE tx.start = p.start AND bucket = 'daily_box'), 0),
               'ranking', COALESCE((SELECT points FROM tx WHERE tx.start = p.start AND bucket = 'ranking'), 0)
             ),
             'spent', jsonb_build_object(
               'bids', COALESCE((SELECT sum(total) FROM sold s WHERE s.start = p.start AND s.currency = 'points'), 0),
               'tickets', -COALESCE((SELECT points FROM tx WHERE tx.start = p.start AND bucket = 'tickets'), 0),
               'boxes_paid', -COALESCE((SELECT points FROM tx WHERE tx.start = p.start AND bucket = 'boxes_paid'), 0),
               'boxes_back', COALESCE((SELECT points FROM tx WHERE tx.start = p.start AND bucket = 'boxes_back'), 0),
               'games_bet', -COALESCE((SELECT points FROM tx WHERE tx.start = p.start AND bucket = 'games_bet'), 0),
               'games_back', COALESCE((SELECT points FROM tx WHERE tx.start = p.start AND bucket = 'games_back'), 0)
             ),
             'other', COALESCE((SELECT points FROM tx WHERE tx.start = p.start AND bucket = 'other'), 0),
             'prizes', jsonb_build_object(
               'listed', COALESCE((SELECT units FROM listed l WHERE l.start = p.start), 0),
               'sold', (SELECT count(*) FROM sold s WHERE s.start = p.start),
               'start_total', COALESCE((SELECT sum(start_price) FROM sold s WHERE s.start = p.start AND s.currency = 'points'), 0),
               'final_total', COALESCE((SELECT sum(total) FROM sold s WHERE s.start = p.start AND s.currency = 'points'), 0),
               'vip_sold', (SELECT count(*) FROM sold s WHERE s.start = p.start AND s.currency = 'vip'),
               'winners', (SELECT count(DISTINCT w.user_id) FROM winners w WHERE w.start = p.start)
             )
           )
           ORDER BY p.start DESC
         )
    INTO v_periods
    FROM periods p;

  -- Premios vendidos del rango, uno a uno: precio final frente a su salida.
  SELECT COALESCE(jsonb_agg(x.j ORDER BY x.created_at DESC, x.id DESC), '[]'::jsonb)
    INTO v_sold
    FROM (
      SELECT o.id, o.created_at,
             jsonb_build_object(
               'order_id', o.id,
               'period', date_trunc(v_unit, to_timestamp(o.created_at) AT TIME ZONE 'Europe/Andorra')::date,
               'created_at', o.created_at,
               'product', pr.name,
               'currency', COALESCE(o.currency, 'points'),
               'start_price', pr.price,
               'final_price', o.total,
               'username', u.username
             ) AS j
        FROM orders o
        JOIN products pr ON pr.id = o.product_id
        LEFT JOIN users u ON u.id = o.user_id
       WHERE o.created_at >= v_from AND o.status <> 2
       ORDER BY o.created_at DESC, o.id DESC
       LIMIT 500
    ) x;

  RETURN jsonb_build_object(
    'unit', v_unit,
    'periods', COALESCE(v_periods, '[]'::jsonb),
    'sold', v_sold
  );
END $$;

DO $$
DECLARE
  fn text;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'games_settle(integer, text, text, text, text, jsonb)',
    'admin_stats(text, integer)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', fn);
    BEGIN
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM anon, authenticated', fn);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn);
    EXCEPTION WHEN undefined_object THEN NULL;
    END;
  END LOOP;
END $$;
