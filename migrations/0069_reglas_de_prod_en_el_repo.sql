-- 0069: copia en el repo de dos cambios que YA están en producción y no
-- estaban en ninguna migración (se hicieron a mano en el editor SQL):
--   · 04/12/2026: premios normales, 1 por persona cada `cooldownDays` días
--     (ventana móvil; por defecto 7). VIP sigue siendo 1 al mes natural.
--   · 05/12/2026: las pujas solo se aceptan con el directo en marcha.
-- Sin esta migración, cualquier migración futura que vuelva a crear
-- place_bid o auction_wins_in_month a partir del repo deshacía las dos
-- reglas sin que nadie se diera cuenta. Aplicarla en producción no cambia
-- nada (es lo mismo que ya hay).

CREATE OR REPLACE FUNCTION public.auction_wins_in_month(p_user_id integer, p_now integer, p_currency text)
 RETURNS integer
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT count(*)::integer
    FROM orders o
    LEFT JOIN products pr ON pr.id = o.product_id
   WHERE o.user_id = p_user_id
     AND o.bid_round IS NOT NULL
     AND o.status <> 2
     AND o.currency = p_currency
     AND CASE WHEN p_currency = 'vip'
              THEN ad_month(o.created_at) = ad_month(p_now)
              ELSE o.created_at > p_now - GREATEST(shop_cfg('cooldownDays', 7), 1)::integer * 86400
         END
     AND (p_currency = 'vip' OR COALESCE(pr.counts_for_cap, true))
$function$;

CREATE OR REPLACE FUNCTION place_bid(p_user_id integer, p_product_id integer, p_amount integer)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $$
DECLARE
  p products%ROWTYPE;
  u users%ROWTYPE;
  v_pct numeric := GREATEST(shop_cfg('minIncrementPct', 5), 0);
  v_battle numeric := GREATEST(shop_cfg('battleMinutes', 30), 1);
  v_window numeric := GREATEST(shop_cfg('extendWindowMinutes', 2), 0);
  v_extend numeric := GREATEST(shop_cfg('extendMinutes', 2), 0);
  v_min_age numeric := GREATEST(shop_cfg('minAccountAgeDays', 30), 0);
  v_cap integer := GREATEST(shop_cfg('maxWinsPerMonth', 3), 1)::integer;
  v_max_open integer := GREATEST(shop_cfg('maxOpenAuctions', 3), 1)::integer;
  v_opening boolean;
  v_block text;
  v_vip_state text;
  v_leading integer;
  v_min bigint;
  v_next_min bigint;
  v_prev_user integer;
  v_prev_amount integer;
  v_prev_held integer;
  v_prev_voided boolean := false;
  v_ends integer;
  v_extended boolean := false;
  v_bid_id integer;
  v_balance integer;
  v_now integer := extract(epoch FROM now())::integer;
BEGIN
  -- Pujas solo con el directo en marcha (Mateo, 05/12/2026): deshace la 0058 solo para pujar.
  IF NOT EXISTS (SELECT 1 FROM stream_sessions WHERE ended_at IS NULL) THEN
    RAISE EXCEPTION 'AUCTION_NOT_ACTIVE';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'INVALID_AMOUNT';
  END IF;

  SELECT * INTO p FROM products WHERE id = p_product_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PRODUCT_NOT_FOUND';
  END IF;
  IF NOT p.is_auction THEN
    RAISE EXCEPTION 'PRODUCT_NOT_AUCTION';
  END IF;
  IF p.auction_status NOT IN ('waiting', 'in_progress') THEN
    RAISE EXCEPTION 'AUCTION_NOT_ACTIVE';
  END IF;
  IF p.stock <= 0 THEN
    RAISE EXCEPTION 'OUT_OF_STOCK';
  END IF;
  IF p.auction_status = 'in_progress' THEN
    IF p.auction_ends_at IS NULL THEN
      RAISE EXCEPTION 'AUCTION_MISSING_END_DATE';
    END IF;
    IF v_now >= p.auction_ends_at THEN
      RAISE EXCEPTION 'AUCTION_ENDED';
    END IF;
  END IF;

  v_opening := p.auction_status = 'waiting';

  -- Abrir una puja (primera oferta): fecha del premio y cierre de mes. Ya no
  -- hace falta directo (0058): se puede pujar en cualquier momento.
  -- Una puja ya abierta no pasa por aquí: termina con normalidad.
  IF v_opening THEN
    IF p.currency = 'vip' THEN
      v_vip_state := vip_product_state(p.available_from, v_now);
      IF v_vip_state <> 'open' THEN
        RAISE EXCEPTION 'VIP_NOT_OPEN' USING DETAIL = v_vip_state;
      END IF;
    ELSE
      IF p.available_from IS NOT NULL AND v_now < p.available_from THEN
        RAISE EXCEPTION 'NOT_AVAILABLE_YET' USING DETAIL = p.available_from::text;
      END IF;
    END IF;

    v_block := auction_opening_blocked(v_now);
    IF v_block IS NOT NULL THEN
      RAISE EXCEPTION '%', v_block;
    END IF;
  END IF;

  IF v_opening THEN
    v_prev_user := NULL;
    v_prev_amount := 0;
  ELSE
    v_prev_user := p.current_bidder_user_id;
    v_prev_amount := CASE WHEN v_prev_user IS NULL THEN 0 ELSE COALESCE(p.current_bid, 0) END;
  END IF;

  -- Bloquea pujador y postor anterior siempre por id creciente: dos pujas
  -- cruzadas (A en P, B en Q) no pueden esperarse entre sí.
  PERFORM 1 FROM users
    WHERE id IN (p_user_id, v_prev_user)
    ORDER BY id
    FOR UPDATE;

  SELECT * INTO u FROM users WHERE id = p_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'USER_NOT_FOUND';
  END IF;
  IF COALESCE(u.is_banned, false) THEN
    RAISE EXCEPTION 'USER_BANNED';
  END IF;
  -- Premio en puntos VIP: solo pujan los usuarios verificados.
  IF p.currency = 'vip' AND NOT COALESCE(u.is_verified, false) THEN
    RAISE EXCEPTION 'VERIFIED_REQUIRED';
  END IF;
  IF u.adult_confirmed_at IS NULL THEN
    RAISE EXCEPTION 'ADULT_REQUIRED';
  END IF;
  IF u.kick_id IS NULL AND u.twitch_id IS NULL THEN
    RAISE EXCEPTION 'USER_ACCOUNT_NOT_LINKED';
  END IF;
  -- Twitch: fecha de creación; Kick no la expone, se usa la de vinculación.
  IF NOT (
    (u.twitch_created_at IS NOT NULL AND u.twitch_created_at <= v_now - v_min_age * 86400)
    OR (u.kick_linked_at IS NOT NULL AND u.kick_linked_at <= v_now - v_min_age * 86400)
  ) THEN
    RAISE EXCEPTION 'ACCOUNT_TOO_NEW' USING DETAIL = v_min_age::integer::text;
  END IF;
  IF p.requires_trade_link AND COALESCE(btrim(u.steam_trade_url), '') = '' THEN
    RAISE EXCEPTION 'TRADE_LINK_REQUIRED';
  END IF;

  IF p.currency = 'vip' THEN
    -- Como mucho un premio VIP por persona y mes: ni ganado ya, ni liderando otro.
    IF auction_wins_in_month(p_user_id, v_now, 'vip') >= 1 THEN
      RAISE EXCEPTION 'VIP_WIN_CAP_REACHED';
    END IF;
    IF EXISTS (SELECT 1 FROM products
                WHERE currency = 'vip' AND id <> p.id
                  AND auction_status IN ('in_progress', 'finalizing')
                  AND current_bidder_user_id = p_user_id) THEN
      RAISE EXCEPTION 'VIP_ALREADY_LEADING';
    END IF;
  ELSIF p.counts_for_cap THEN
    -- Tope de premios normales al mes: los ya ganados más las pujas que va
    -- ganando ahora mismo en OTROS premios (los que no cuentan, aparte).
    SELECT count(*)::integer INTO v_leading
      FROM products
     WHERE currency <> 'vip' AND counts_for_cap AND id <> p.id
       AND auction_status IN ('in_progress', 'finalizing')
       AND current_bidder_user_id = p_user_id;
    IF auction_wins_in_month(p_user_id, v_now, 'points') + v_leading >= v_cap THEN
      RAISE EXCEPTION 'MONTHLY_WIN_CAP_REACHED' USING DETAIL = v_cap::text;
    END IF;
  END IF;

  -- Primera puja: al menos el precio de salida. Siguientes: al menos +pct % (mínimo +1).
  IF v_prev_user IS NULL THEN
    v_min := GREATEST(p.price, 1);
  ELSE
    v_min := GREATEST(
      p.price::bigint,
      v_prev_amount::bigint + GREATEST(ceil(v_prev_amount * v_pct / 100.0)::bigint, 1)
    );
  END IF;
  IF p_amount < v_min THEN
    RAISE EXCEPTION 'BID_TOO_LOW' USING DETAIL = v_min::text;
  END IF;

  -- Máximo de pujas normales abiertas a la vez. El cerrojo hace que dos
  -- aperturas simultáneas de premios distintos se cuenten una detrás de otra.
  IF v_opening AND p.currency <> 'vip' THEN
    PERFORM pg_advisory_xact_lock(hashtext('shop:auction_open'));
    IF (SELECT count(*) FROM products
         WHERE is_auction AND currency <> 'vip' AND id <> p.id
           AND auction_status = 'in_progress' AND auction_ends_at > v_now) >= v_max_open THEN
      RAISE EXCEPTION 'MAX_OPEN_AUCTIONS' USING DETAIL = v_max_open::text;
    END IF;
  END IF;

  IF v_opening THEN
    v_ends := v_now + (v_battle * 60)::integer;
  ELSIF v_now >= p.auction_ends_at - (v_window * 60)::integer THEN
    v_ends := p.auction_ends_at + (v_extend * 60)::integer;
    v_extended := v_extend > 0;
  ELSE
    v_ends := p.auction_ends_at;
  END IF;

  -- Si los puntos del postor anterior se retuvieron antes de un reinicio de
  -- saldos, ya no existen: ni se devuelven ni descuentan de una subida propia.
  IF v_prev_user IS NOT NULL THEN
    SELECT max(created_at) INTO v_prev_held
      FROM product_bids
     WHERE product_id = p.id AND auction_round = p.auction_round AND user_id = v_prev_user;
    v_prev_voided := auction_hold_voided(v_prev_held, p.currency);
  END IF;

  INSERT INTO product_bids (product_id, user_id, amount, created_at, auction_round)
  VALUES (p.id, p_user_id, p_amount, v_now, p.auction_round)
  RETURNING id INTO v_bid_id;

  IF v_prev_user IS NOT NULL AND v_prev_user = p_user_id AND NOT v_prev_voided THEN
    -- Sube su propia puja: solo se retiene la diferencia.
    v_balance := wallet_move(p.currency, p_user_id, p_amount - v_prev_amount, 'debit', 'bid_hold', 'product', p.id::text,
                             NULL, jsonb_build_object('bid_id', v_bid_id, 'round', p.auction_round));
  ELSE
    v_balance := wallet_move(p.currency, p_user_id, p_amount, 'debit', 'bid_hold', 'product', p.id::text,
                             NULL, jsonb_build_object('bid_id', v_bid_id, 'round', p.auction_round));
    IF v_prev_user IS NOT NULL AND v_prev_user <> p_user_id AND v_prev_amount > 0 AND NOT v_prev_voided THEN
      PERFORM wallet_move(p.currency, v_prev_user, v_prev_amount, 'refund', 'bid_refund', 'product', p.id::text,
                          NULL, jsonb_build_object('outbid_by_bid_id', v_bid_id, 'round', p.auction_round));
    END IF;
  END IF;

  UPDATE products
     SET current_bid = p_amount,
         current_bidder_user_id = p_user_id,
         auction_status = 'in_progress',
         auction_ends_at = v_ends,
         auction_prize_assigned = false
   WHERE id = p.id;

  v_next_min := GREATEST(p.price::bigint, p_amount::bigint + GREATEST(ceil(p_amount * v_pct / 100.0)::bigint, 1));

  RETURN jsonb_build_object(
    'bid_id', v_bid_id,
    'product_id', p.id,
    'amount', p_amount,
    'created_at', v_now,
    'auction_round', p.auction_round,
    'min_bid_increment', p.min_bid_increment,
    'auction_status', 'in_progress',
    'auction_ends_at', v_ends,
    'extended', v_extended,
    'min_next_bid', v_next_min,
    'previous_bidder_user_id', CASE WHEN v_prev_user = p_user_id THEN NULL ELSE v_prev_user END,
    'previous_amount', CASE WHEN v_prev_voided THEN 0 ELSE v_prev_amount END,
    'balance', v_balance,
    'currency', p.currency,
    'opened', v_opening
  );
END $$;
