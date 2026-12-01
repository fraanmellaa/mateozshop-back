-- 0059 · Reinicio mensual atascado: no borrar lo ganado después (1 dic 2026).
--
-- Aplicar a mano en el SQL editor de Supabase, DESPUÉS de la 0058. Se puede
-- ejecutar más de una vez. No toca datos al aplicarla.
--
-- Problema: si el paso «saldos a 0» del reinicio mensual se atasca, a las 3 h
-- el back deja de bloquear (MAX_BLOCK_SECONDS en utils/economy/monthly.ts) y
-- la gente vuelve a ganar puntos del mes nuevo. Cuando el reinicio se reanuda,
-- economy_reset_balances retiraba el saldo entero, también esos puntos nuevos.
--
-- Arreglo: lo ganado (op = 'credit') desde que caducó el bloqueo
-- (started_at + 3 h) queda protegido; solo se retira el resto. Si el reinicio
-- va bien (antes de 3 h) no cambia nada.

-- Puntos del mes nuevo de un usuario que el reinicio no debe retirar.
CREATE OR REPLACE FUNCTION economy_reset_protected(p_user_id integer, p_month text)
RETURNS integer
LANGUAGE sql STABLE
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(sum(pt.amount), 0)::integer
    FROM point_transactions pt
    JOIN monthly_resets mr ON mr.month = p_month
   WHERE pt.user_id = p_user_id
     AND pt.op = 'credit'
     AND pt.created_at >= mr.started_at + 10800
$$;

CREATE OR REPLACE FUNCTION economy_reset_balances(p_month text, p_limit integer DEFAULT 500)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $$
DECLARE
  r record;
  v_bal integer;
  v_take integer;
  v_done integer := 0;
  v_remaining integer;
BEGIN
  IF EXISTS (SELECT 1 FROM products
              WHERE is_auction
                AND auction_status IN ('in_progress', 'finalizing')
                AND current_bidder_user_id IS NOT NULL
                AND COALESCE(current_bid, 0) > 0) THEN
    RAISE EXCEPTION 'AUCTIONS_STILL_OPEN';
  END IF;

  FOR r IN
    SELECT u.id FROM users u
     WHERE u.total_points - u.used_points > economy_reset_protected(u.id, p_month)
       AND NOT EXISTS (
         SELECT 1 FROM point_transactions pt
          WHERE pt.idempotency_key = 'monthly_reset:' || p_month || ':' || u.id)
     ORDER BY u.id
     LIMIT p_limit
  LOOP
    SELECT total_points - used_points INTO v_bal FROM users WHERE id = r.id FOR UPDATE;
    v_take := v_bal - economy_reset_protected(r.id, p_month);
    IF v_take > 0 THEN
      PERFORM points_move(
        r.id, v_take, 'revoke', 'monthly_reset', 'monthly_reset', p_month,
        'monthly_reset:' || p_month || ':' || r.id
      );
      v_done := v_done + 1;
    END IF;
  END LOOP;

  SELECT count(*) INTO v_remaining FROM users u
   WHERE u.total_points - u.used_points > economy_reset_protected(u.id, p_month)
     AND NOT EXISTS (
       SELECT 1 FROM point_transactions pt
        WHERE pt.idempotency_key = 'monthly_reset:' || p_month || ':' || u.id);

  RETURN jsonb_build_object('processed', v_done, 'remaining', v_remaining);
END $$;

DO $$ BEGIN
  REVOKE ALL ON FUNCTION economy_reset_protected(integer, text) FROM PUBLIC;
  BEGIN
    REVOKE ALL ON FUNCTION economy_reset_protected(integer, text) FROM anon, authenticated;
    GRANT EXECUTE ON FUNCTION economy_reset_protected(integer, text) TO service_role;
  EXCEPTION WHEN undefined_object THEN NULL; -- roles de Supabase ausentes
  END;
END $$;

NOTIFY pgrst, 'reload schema';
