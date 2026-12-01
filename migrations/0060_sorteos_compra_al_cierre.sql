-- 0060 · Sorteos: ningún ticket pagado se queda fuera del sorteo (1 dic 2026).
--
-- Aplicar a mano en el SQL editor de Supabase, DESPUÉS de la 0059. Se puede
-- ejecutar más de una vez. No toca datos.
--
-- Qué cambia: buy_giveaway_ticket comprueba el final del sorteo con la hora
-- real tras bloquear la fila (clock_timestamp) en vez de la del inicio de la
-- transacción. Junto con el cambio del back (el sorteo espera al bloqueo antes
-- de leer las entradas), una compra que llega justo al final o durante un
-- cierre anticipado o se rechaza (GIVEAWAY_CLOSED, sin cobrar) o entra en la
-- lista del sorteo. Es la misma función de la 0024 con esa línea.

CREATE OR REPLACE FUNCTION buy_giveaway_ticket(p_user_id integer, p_giveaway_id integer)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $$
DECLARE
  g giveaways%ROWTYPE;
  v_kick text;
  v_twitch text;
  v_adult integer;
  v_twitch_created integer;
  v_kick_linked integer;
  v_min_days integer;
  v_entry_id integer;
  v_balance integer;
  v_now integer := extract(epoch FROM now())::integer;
BEGIN
  SELECT * INTO g FROM giveaways WHERE id = p_giveaway_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'GIVEAWAY_NOT_FOUND';
  END IF;
  -- La hora de AHORA, no la del inicio de la transacción: si esta compra ha
  -- esperado al bloqueo (cierre anticipado o el sorteo leyendo las entradas),
  -- no puede colarse después del final.
  v_now := extract(epoch FROM clock_timestamp())::integer;
  IF v_now < g.start_at THEN
    RAISE EXCEPTION 'GIVEAWAY_NOT_STARTED';
  END IF;
  IF g.is_closed OR g.winner IS NOT NULL OR v_now >= g.end_at THEN
    RAISE EXCEPTION 'GIVEAWAY_CLOSED';
  END IF;

  SELECT kick_id, twitch_id, adult_confirmed_at, twitch_created_at, kick_linked_at
    INTO v_kick, v_twitch, v_adult, v_twitch_created, v_kick_linked
    FROM users WHERE id = p_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'USER_NOT_FOUND';
  END IF;
  IF v_kick IS NULL AND v_twitch IS NULL THEN
    RAISE EXCEPTION 'USER_ACCOUNT_NOT_LINKED';
  END IF;
  IF v_adult IS NULL THEN
    RAISE EXCEPTION 'ADULT_REQUIRED';
  END IF;
  v_min_days := redeem_min_account_age_days();
  IF NOT redeem_account_old_enough(v_twitch_created, v_kick_linked, v_min_days, v_now) THEN
    RAISE EXCEPTION 'ACCOUNT_TOO_NEW' USING DETAIL = v_min_days::text;
  END IF;

  INSERT INTO giveaways_entries (giveaway_id, user_id)
  VALUES (g.id, p_user_id)
  RETURNING id INTO v_entry_id;

  IF g.cost > 0 THEN
    v_balance := points_move(p_user_id, g.cost, 'debit', 'giveaway_ticket', 'giveaway_entry', v_entry_id::text);
  ELSE
    IF EXISTS (SELECT 1 FROM users WHERE id = p_user_id AND COALESCE(is_banned, false)) THEN
      RAISE EXCEPTION 'USER_BANNED';
    END IF;
    SELECT total_points - used_points INTO v_balance FROM users WHERE id = p_user_id;
  END IF;

  RETURN jsonb_build_object(
    'entry_id', v_entry_id,
    'giveaway_id', g.id,
    'user_id', p_user_id,
    'balance', v_balance
  );
END $$;

NOTIFY pgrst, 'reload schema';
