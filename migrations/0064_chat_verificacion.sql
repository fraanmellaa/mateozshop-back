-- 0064: chat de soporte de la verificación por capturas (VIP).
-- Aplicar a mano en el SQL editor de Supabase DESPUÉS de la 0032. Se puede
-- ejecutar más de una vez.
--
-- Una conversación por usuario (verification_chats) con sus mensajes
-- (verification_messages). Escriben el usuario (desde la web), el equipo
-- (desde el panel) y el sistema (al aprobar o rechazar una captura, con el
-- motivo). Cada lado guarda hasta qué mensaje ha leído, para los avisos de
-- «mensaje nuevo». Solo el service role (el back) lee y escribe.

SET search_path TO public;

CREATE TABLE IF NOT EXISTS verification_chats (
  user_id integer PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  status text NOT NULL DEFAULT 'open',          -- open | closed (se reabre si el usuario escribe)
  last_message_at integer NOT NULL,
  last_author text NOT NULL,                     -- user | mod | system
  user_read_id bigint NOT NULL DEFAULT 0,        -- último mensaje que ha visto el usuario
  mod_read_id bigint NOT NULL DEFAULT 0,         -- último mensaje que ha visto el equipo
  created_at integer NOT NULL,
  CONSTRAINT verification_chats_status_chk CHECK (status IN ('open', 'closed'))
);
CREATE INDEX IF NOT EXISTS idx_verification_chats_inbox ON verification_chats (status, last_message_at DESC);

CREATE TABLE IF NOT EXISTS verification_messages (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id integer NOT NULL REFERENCES verification_chats(user_id) ON DELETE CASCADE ON UPDATE CASCADE,
  request_id bigint REFERENCES verification_requests(id) ON DELETE SET NULL,
  author text NOT NULL,
  author_name text,
  body text NOT NULL,
  created_at integer NOT NULL,
  CONSTRAINT verification_messages_author_chk CHECK (author IN ('user', 'mod', 'system')),
  CONSTRAINT verification_messages_body_chk CHECK (char_length(body) BETWEEN 1 AND 800)
);
CREATE INDEX IF NOT EXISTS idx_verification_messages_chat ON verification_messages (user_id, id);

-- Escribe un mensaje (y crea la conversación si no existía). Bajo bloqueo de la
-- conversación: dos mensajes a la vez del mismo usuario no se saltan el freno.
--   p_min_gap: segundos mínimos entre dos mensajes del usuario (anti-spam).
-- Lanza TOO_FAST si el usuario escribe antes de tiempo.
CREATE OR REPLACE FUNCTION verification_chat_post(
  p_user_id integer, p_author text, p_author_name text, p_body text,
  p_request_id bigint DEFAULT NULL, p_min_gap integer DEFAULT 2
) RETURNS jsonb
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $$
DECLARE
  v_now integer := extract(epoch FROM now())::integer;
  v_last integer;
  m verification_messages%ROWTYPE;
BEGIN
  IF p_author NOT IN ('user', 'mod', 'system') OR p_body IS NULL OR char_length(btrim(p_body)) = 0 THEN
    RAISE EXCEPTION 'INVALID_REQUEST';
  END IF;

  INSERT INTO verification_chats (user_id, last_message_at, last_author, created_at)
  VALUES (p_user_id, v_now, p_author, v_now)
  ON CONFLICT (user_id) DO NOTHING;
  PERFORM 1 FROM verification_chats WHERE user_id = p_user_id FOR UPDATE;

  IF p_author = 'user' THEN
    SELECT max(created_at) INTO v_last FROM verification_messages WHERE user_id = p_user_id AND author = 'user';
    IF v_last IS NOT NULL AND v_now - v_last < p_min_gap THEN
      RAISE EXCEPTION 'TOO_FAST';
    END IF;
  END IF;

  INSERT INTO verification_messages (user_id, request_id, author, author_name, body, created_at)
  VALUES (p_user_id, p_request_id, p_author, p_author_name, btrim(p_body), v_now)
  RETURNING * INTO m;

  UPDATE verification_chats
     SET last_message_at = v_now,
         last_author = p_author,
         -- Si escribe el usuario o el sistema, la conversación vuelve a la bandeja.
         status = CASE WHEN p_author IN ('user', 'system') THEN 'open' ELSE status END,
         user_read_id = CASE WHEN p_author = 'user' THEN m.id ELSE user_read_id END,
         mod_read_id = CASE WHEN p_author = 'mod' THEN m.id ELSE mod_read_id END
   WHERE user_id = p_user_id;

  RETURN jsonb_build_object(
    'id', m.id, 'author', m.author, 'author_name', m.author_name, 'body', m.body,
    'request_id', m.request_id, 'created_at', m.created_at
  );
END $$;

-- Bandeja del panel: conversaciones con lo último y cuántos mensajes del usuario
-- quedan por leer. p_status NULL = todas.
CREATE OR REPLACE FUNCTION verification_chat_inbox(p_status text DEFAULT 'open', p_limit integer DEFAULT 100)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path FROM CURRENT
AS $$
  SELECT COALESCE(jsonb_agg(x ORDER BY (x->>'unread')::int > 0 DESC, (x->>'last_message_at')::int DESC), '[]'::jsonb)
    FROM (
      SELECT jsonb_build_object(
        'user_id', c.user_id,
        'username', u.username,
        'status', c.status,
        'last_message_at', c.last_message_at,
        'last_author', c.last_author,
        'last_body', (SELECT left(m.body, 140) FROM verification_messages m WHERE m.user_id = c.user_id ORDER BY m.id DESC LIMIT 1),
        'unread', (SELECT count(*) FROM verification_messages m WHERE m.user_id = c.user_id AND m.author = 'user' AND m.id > c.mod_read_id)
      ) AS x
        FROM verification_chats c
        JOIN users u ON u.id = c.user_id
       WHERE p_status IS NULL OR c.status = p_status
       ORDER BY c.last_message_at DESC
       LIMIT p_limit
    ) t
$$;

DO $$
DECLARE
  fn text;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'verification_chat_post(integer, text, text, text, bigint, integer)',
    'verification_chat_inbox(text, integer)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', fn);
    BEGIN
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM anon, authenticated', fn);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn);
    EXCEPTION WHEN undefined_object THEN NULL;
    END;
  END LOOP;
END $$;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['verification_chats', 'verification_messages'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    BEGIN
      EXECUTE format('REVOKE ALL ON TABLE %I FROM anon, authenticated', t);
      EXECUTE format('GRANT ALL ON TABLE %I TO service_role', t);
    EXCEPTION WHEN undefined_object THEN NULL;
    END;
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
