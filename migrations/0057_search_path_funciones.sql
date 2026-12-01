-- 0057 · search_path fijo en las funciones que no lo tenían (1 dic 2026).
--
-- Aplicar a mano en el SQL editor de Supabase, DESPUÉS de la 0056. Se puede
-- ejecutar más de una vez. No cambia la lógica de ninguna función ni toca datos:
-- solo les fija `search_path = public, pg_temp` (el aviso «Function Search Path
-- Mutable» del Security Advisor de Supabase).
--
-- Va por nombre y a todas sus versiones (sobrecargas) del esquema public que
-- aún no tengan search_path, así que no depende de la firma exacta. Todas usan
-- solo tablas de public y funciones de pg_catalog (gen_random_uuid, sha256,
-- clock_timestamp…), que siempre se encuentran.

DO $$
DECLARE
  f regprocedure;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.prokind = 'f'
       AND p.proname IN (
         'ad_day', 'ad_month',
         'classic_prediction_bump', 'classic_prediction_check', 'classic_prediction_check_limits',
         'classic_prediction_clean_options', 'classic_prediction_json', 'classic_prediction_sum',
         'classic_prediction_votable', 'classic_prediction_zeros',
         'crash_bet_json', 'crash_now_ms',
         'dup_email_key', 'dup_text_key',
         'economy_live_day', 'economy_month_end', 'economy_month_start', 'economy_prev_live_day',
         'fair_hash', 'fair_random_hex',
         'redeem_account_old_enough',
         'stream_clean_origin'
       )
       AND NOT EXISTS (
         SELECT 1 FROM unnest(COALESCE(p.proconfig, ARRAY[]::text[])) AS c(setting)
          WHERE c.setting LIKE 'search_path=%'
       )
  LOOP
    EXECUTE format('ALTER FUNCTION %s SET search_path = public, pg_temp', f);
  END LOOP;
END $$;
