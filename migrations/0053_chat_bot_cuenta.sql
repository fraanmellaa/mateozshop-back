-- 0053 · Cuenta del bot del chat y avisos de las predicciones (1 dic 2026).
--
-- Aplicar a mano en el SQL editor de Supabase, después de la 0052. Se puede
-- ejecutar más de una vez. No toca nada de lo que hay.
--
-- Para qué: el bot escribe en el chat de Kick y de Twitch con SU cuenta
-- (mateozshop), una cuenta aparte del canal. La conexión del canal
-- (`streamer_connections`) sigue siendo solo para leer el chat.
--
--  · `chat_bot_tokens`: los tokens de la cuenta del bot en cada plataforma. Se
--    conectan desde Ajustes → «Bot del chat». Solo los lee el servidor; no
--    salen por ninguna API ni llegan a la web.
--  · `chat_bot_avisos` + `chat_bot_aviso_claim`: cada estado de una predicción
--    (abierta, cerrada, resultado, anulada) se avisa UNA sola vez, lo dispare
--    quien lo dispare (panel de admin, /directo, !cerrar o el cierre automático).
--  · `chat_bot_lluvia` + `chat_bot_rain`: como mucho un aviso de lluvia cada 30
--    segundos; las que llegan mientras tanto se suman y salen en un solo mensaje.
--
-- Sin esta migración todo lo demás funciona igual: el bot no escribe.

SET search_path TO public;

CREATE TABLE IF NOT EXISTS chat_bot_tokens (
  plataforma text PRIMARY KEY CHECK (plataforma IN ('kick', 'twitch')),
  user_id text NOT NULL,                 -- id de la cuenta del bot en esa plataforma
  nombre text,                           -- su nombre, para enseñarlo en Ajustes
  access_token text NOT NULL,
  refresh_token text,
  expires_at timestamptz,
  ultimo_error text,                     -- por qué falló el último refresco (sale «desconectado»)
  actualizado_en timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE chat_bot_tokens ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS chat_bot_avisos (
  clave text PRIMARY KEY,                -- tipo:id:estado, p. ej. «bono:12:cerrada»
  creado_en integer NOT NULL
);
ALTER TABLE chat_bot_avisos ENABLE ROW LEVEL SECURITY;

-- true la primera vez que se pide esa clave; false las siguientes. Así un mismo
-- estado no se avisa dos veces aunque lleguen dos llamadas a la vez.
CREATE OR REPLACE FUNCTION chat_bot_aviso_claim(p_clave text) RETURNS boolean
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $$
DECLARE
  v_now integer := extract(epoch FROM now())::integer;
  v_rows integer;
BEGIN
  IF p_clave IS NULL OR char_length(p_clave) < 3 OR char_length(p_clave) > 120 THEN
    RAISE EXCEPTION 'INVALID_NOTICE';
  END IF;
  DELETE FROM chat_bot_avisos WHERE creado_en < v_now - 30 * 86400;
  INSERT INTO chat_bot_avisos (clave, creado_en) VALUES (p_clave, v_now) ON CONFLICT (clave) DO NOTHING;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows > 0;
END $$;

CREATE TABLE IF NOT EXISTS chat_bot_lluvia (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),   -- una sola fila
  enviado_en integer NOT NULL DEFAULT 0,            -- cuándo salió el último aviso
  pendiente integer NOT NULL DEFAULT 0              -- puntos de lluvias aún sin avisar
);
ALTER TABLE chat_bot_lluvia ENABLE ROW LEVEL SECURITY;

-- Apunta una lluvia de `p_points` puntos (0 = solo mirar si toca avisar de las
-- pendientes). Devuelve {"send": N, "wait": S}:
--   · send > 0: hay que avisar ahora de una lluvia de N puntos (esta más las
--     que estuvieran pendientes) y queda apuntado que ya se ha avisado.
--   · send = 0 y wait > 0: aún no han pasado `p_gap` segundos desde el último
--     aviso; los puntos quedan pendientes y faltan S segundos.
CREATE OR REPLACE FUNCTION chat_bot_rain(p_points integer, p_gap integer DEFAULT 30) RETURNS jsonb
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $$
DECLARE
  v_now integer := extract(epoch FROM now())::integer;
  s chat_bot_lluvia%ROWTYPE;
  v_total integer;
BEGIN
  IF p_points IS NULL OR p_points < 0 OR p_gap IS NULL OR p_gap < 0 THEN
    RAISE EXCEPTION 'INVALID_RAIN';
  END IF;
  INSERT INTO chat_bot_lluvia (id) VALUES (true) ON CONFLICT (id) DO NOTHING;
  SELECT * INTO s FROM chat_bot_lluvia WHERE id FOR UPDATE;

  v_total := s.pendiente + p_points;
  IF v_total = 0 THEN RETURN jsonb_build_object('send', 0, 'wait', 0); END IF;

  IF v_now - s.enviado_en >= p_gap THEN
    UPDATE chat_bot_lluvia SET enviado_en = v_now, pendiente = 0 WHERE id;
    RETURN jsonb_build_object('send', v_total, 'wait', 0);
  END IF;

  UPDATE chat_bot_lluvia SET pendiente = v_total WHERE id;
  RETURN jsonb_build_object('send', 0, 'wait', p_gap - (v_now - s.enviado_en));
END $$;

-- Solo el servidor (service_role).
DO $$
DECLARE
  fn text;
BEGIN
  FOREACH fn IN ARRAY ARRAY['chat_bot_aviso_claim(text)', 'chat_bot_rain(integer, integer)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', fn);
    BEGIN
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM anon, authenticated', fn);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn);
    EXCEPTION WHEN undefined_object THEN NULL; -- roles de Supabase ausentes
    END;
  END LOOP;
END $$;

DO $$ BEGIN
  REVOKE ALL ON TABLE chat_bot_tokens, chat_bot_avisos, chat_bot_lluvia FROM anon, authenticated;
EXCEPTION WHEN undefined_object THEN NULL; END $$;

NOTIFY pgrst, 'reload schema';
