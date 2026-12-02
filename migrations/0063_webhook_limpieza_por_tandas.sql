-- 0063: el registro de webhooks (claim_webhook_event) sin picos de lentitud.
-- Aplicar a mano en el SQL editor de Supabase DESPUÉS de la 0020. Se puede
-- ejecutar más de una vez.
--
-- Por qué: cada mensaje del chat de Kick y Twitch pasa por aquí. Una de cada
-- cien veces la función borraba de golpe TODOS los ids de más de un día; con
-- mucho chat eso son decenas de miles de filas en una sola petición, que se
-- queda segundos bloqueando a las demás (el 2 dic salió la primera en tiempo
-- total de la base de datos: 3.666 llamadas, 32 ms de media).
-- Ahora borra como mucho 2.000 filas por vez (por el índice de received_at), así
-- que ninguna llamada se alarga, y lo viejo se va limpiando poco a poco.

SET search_path TO public;

CREATE OR REPLACE FUNCTION claim_webhook_event(p_platform text, p_event_id text) RETURNS boolean
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $$
DECLARE
  v_now integer := extract(epoch FROM now())::integer;
  v_rows integer;
BEGIN
  INSERT INTO webhook_events (platform, event_id, received_at)
  VALUES (p_platform, p_event_id, v_now)
  ON CONFLICT (platform, event_id) DO NOTHING;
  GET DIAGNOSTICS v_rows = ROW_COUNT;

  IF random() < 0.01 THEN
    DELETE FROM webhook_events w
     USING (
       SELECT platform, event_id FROM webhook_events
        WHERE received_at < v_now - 86400
        ORDER BY received_at
        LIMIT 2000
     ) viejos
     WHERE w.platform = viejos.platform AND w.event_id = viejos.event_id;
  END IF;

  RETURN v_rows > 0;
END $$;

DO $$
BEGIN
  REVOKE ALL ON FUNCTION claim_webhook_event(text, text) FROM PUBLIC;
  BEGIN
    REVOKE ALL ON FUNCTION claim_webhook_event(text, text) FROM anon, authenticated;
    GRANT EXECUTE ON FUNCTION claim_webhook_event(text, text) TO service_role;
  EXCEPTION WHEN undefined_object THEN NULL;
  END;
END $$;

NOTIFY pgrst, 'reload schema';
