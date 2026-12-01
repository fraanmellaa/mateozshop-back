-- 0050 · Respuestas del bot en el chat (1 dic 2026).
--
-- Aplicar a mano en el SQL editor de Supabase. Se puede ejecutar más de una
-- vez. No toca nada de lo que hay.
--
-- Para qué: el back pasa a contestar en el chat de Kick y de Twitch (jugadas de
-- `!bet`, votos de `!paga`, saldo de `!puntos`, cierre y resultado de las
-- predicciones, lluvias). Para no llenar el chat, las respuestas se agrupan: se
-- apuntan aquí y se mandan juntas, como mucho un mensaje cada 5 segundos por
-- plataforma («@ana 500 a la A · @pepe 1.000 a la C»).
--
--  · `chat_outbox`: respuestas pendientes de enviar.
--  · `chat_bot_state`: cuándo se mandó el último mensaje a cada plataforma.
--  · `chat_outbox_claim`: se lleva de golpe las pendientes si ya han pasado los
--    segundos de espera; si no, dice cuánto falta. Solo una llamada a la vez por
--    plataforma, así que dos servidores no mandan lo mismo.
--
-- Sin esta migración todo lo demás funciona igual: el bot simplemente no escribe.

SET search_path TO public;

CREATE TABLE IF NOT EXISTS chat_outbox (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  platform text NOT NULL CHECK (platform IN ('kick', 'twitch')),
  text text NOT NULL CHECK (char_length(text) BETWEEN 1 AND 300),
  created_at integer NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chat_outbox_platform ON chat_outbox (platform, id);

CREATE TABLE IF NOT EXISTS chat_bot_state (
  platform text PRIMARY KEY CHECK (platform IN ('kick', 'twitch')),
  last_sent_at integer NOT NULL DEFAULT 0
);

-- Devuelve {"texts": [...], "wait": N}. Con respuestas pendientes y la espera
-- cumplida: `texts` trae las pendientes (de la más antigua a la más nueva, como
-- mucho p_limit) y ya no están en la cola. Si aún no toca: `texts` vacío y
-- `wait` los segundos que faltan. Las de más de p_max_age segundos se tiran: una
-- respuesta que llega tarde ya no viene a cuento.
CREATE OR REPLACE FUNCTION chat_outbox_claim(
  p_platform text,
  p_min_gap integer DEFAULT 5,
  p_max_age integer DEFAULT 60,
  p_limit integer DEFAULT 30
) RETURNS jsonb
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $$
DECLARE
  v_now integer := extract(epoch FROM now())::integer;
  v_last integer;
  v_texts jsonb;
BEGIN
  IF p_platform IS NULL OR p_platform NOT IN ('kick', 'twitch') THEN
    RAISE EXCEPTION 'INVALID_PLATFORM';
  END IF;

  INSERT INTO chat_bot_state (platform) VALUES (p_platform) ON CONFLICT (platform) DO NOTHING;
  SELECT last_sent_at INTO v_last FROM chat_bot_state WHERE platform = p_platform FOR UPDATE;

  DELETE FROM chat_outbox
   WHERE platform = p_platform AND created_at < v_now - GREATEST(COALESCE(p_max_age, 60), 1);

  IF NOT EXISTS (SELECT 1 FROM chat_outbox WHERE platform = p_platform) THEN
    RETURN jsonb_build_object('texts', '[]'::jsonb, 'wait', 0);
  END IF;
  IF v_now - v_last < COALESCE(p_min_gap, 5) THEN
    RETURN jsonb_build_object('texts', '[]'::jsonb, 'wait', COALESCE(p_min_gap, 5) - (v_now - v_last));
  END IF;

  WITH taken AS (
    DELETE FROM chat_outbox
     WHERE id IN (SELECT id FROM chat_outbox WHERE platform = p_platform
                   ORDER BY id LIMIT LEAST(GREATEST(COALESCE(p_limit, 30), 1), 100))
    RETURNING id, text
  )
  SELECT COALESCE(jsonb_agg(text ORDER BY id), '[]'::jsonb) INTO v_texts FROM taken;

  UPDATE chat_bot_state SET last_sent_at = v_now WHERE platform = p_platform;
  RETURN jsonb_build_object('texts', v_texts, 'wait', 0);
END $$;

DO $$ BEGIN
  REVOKE ALL ON FUNCTION chat_outbox_claim(text, integer, integer, integer) FROM PUBLIC;
  BEGIN
    REVOKE ALL ON FUNCTION chat_outbox_claim(text, integer, integer, integer) FROM anon, authenticated;
    GRANT EXECUTE ON FUNCTION chat_outbox_claim(text, integer, integer, integer) TO service_role;
  EXCEPTION WHEN undefined_object THEN NULL; -- roles de Supabase ausentes
  END;
END $$;

ALTER TABLE chat_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE chat_bot_state ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  GRANT ALL ON TABLE chat_outbox TO service_role;
  GRANT ALL ON TABLE chat_bot_state TO service_role;
EXCEPTION WHEN undefined_object THEN NULL; -- rol de Supabase ausente
END $$;

NOTIFY pgrst, 'reload schema';
