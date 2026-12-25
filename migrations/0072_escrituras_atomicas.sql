-- 0072 · Escrituras atómicas: comentarios de sorteos, fallos de TikTok y timers del chat (26 dic 2026).
--
-- Aplicar a mano en el SQL editor de Supabase. Se puede ejecutar más de una vez.
-- No toca datos existentes: solo crea (o reemplaza) tres funciones.
--
-- Las tres sustituyen un «leer, cambiar en el back y escribir» que podía perder
-- cambios si dos peticiones llegaban a la vez:
--   · giveaway_add_comment: añade un comentario interno a un sorteo en una sola
--     sentencia. Antes, un comentario del admin y la nota de entrega del ganador
--     escritos a la vez se pisaban y uno de los dos se perdía.
--   · tiktok_video_refresh_failed: suma 1 a refresh_failures de un vídeo que
--     TikTok ya no devuelve y, al llegar al máximo, lo marca como no disponible.
--     Antes se sumaba sobre el valor leído al empezar el refresco.
--   · chat_timer_claim: reclama el turno del timer del chat de una plataforma
--     solo si ya ha pasado el hueco mínimo desde el último. Si el cron se solapa
--     consigo mismo, solo una de las dos ejecuciones gana y el mensaje no sale dos veces.
--
-- El back ya usa estas funciones y, mientras no existan, sigue con el camino de
-- antes; por eso da igual subir el código antes o después de aplicar esto.

SET search_path TO public;

-- Añade p_comment al final de giveaways.comments (jsonb; NULL o algo que no sea
-- una lista cuenta como lista vacía). Devuelve la lista completa ya guardada, o
-- NULL si el sorteo no existe.
CREATE OR REPLACE FUNCTION giveaway_add_comment(p_id integer, p_comment jsonb)
RETURNS jsonb
LANGUAGE sql
SET search_path FROM CURRENT
AS $$
  UPDATE giveaways
     SET comments = CASE WHEN jsonb_typeof(comments) = 'array' THEN comments ELSE '[]'::jsonb END
                    || jsonb_build_array(p_comment)
   WHERE id = p_id
  RETURNING comments
$$;

-- Un refresco en el que TikTok respondió pero no devolvió el vídeo: suma un
-- fallo y, si con este llega a p_max_failures, lo da por no disponible
-- (unavailable_at = p_now). Devuelve los fallos que lleva, o NULL si el vídeo no existe.
CREATE OR REPLACE FUNCTION tiktok_video_refresh_failed(p_id integer, p_max_failures integer, p_now integer)
RETURNS integer
LANGUAGE sql
SET search_path FROM CURRENT
AS $$
  UPDATE user_tiktok_videos
     SET refresh_failures = refresh_failures + 1,
         unavailable_at = CASE WHEN refresh_failures + 1 >= p_max_failures THEN p_now ELSE unavailable_at END,
         updated_at = p_now
   WHERE id = p_id
  RETURNING refresh_failures
$$;

-- Turno del timer del chat. El estado vive en app_settings, clave
-- 'chat_timers:<plataforma>' = {sentAt, index}. Solo escribe {sentAt: p_now,
-- index: p_next_index} si el último salió hace al menos p_min_gap segundos
-- (la misma cuenta que timerDue en src/app/utils/chat/timers.ts) o si aún no
-- había ninguno; en ese caso también pone a 0 el contador de mensajes
-- ('chat_timers:<plataforma>:mensajes') y devuelve true. Si no toca, no cambia
-- nada y devuelve false.
-- El ON CONFLICT ... WHERE se evalúa con la fila ya bloqueada y en su versión
-- más reciente: de dos reclamos a la vez, el segundo ve el sentAt del primero y pierde.
CREATE OR REPLACE FUNCTION chat_timer_claim(p_platform text, p_next_index integer, p_min_gap integer, p_now integer)
RETURNS boolean
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $$
DECLARE
  v_claimed boolean;
BEGIN
  IF p_platform IS NULL OR btrim(p_platform) = '' THEN
    RAISE EXCEPTION 'INVALID_PLATFORM';
  END IF;

  INSERT INTO app_settings AS s (key, value, updated_at)
  VALUES ('chat_timers:' || p_platform, jsonb_build_object('sentAt', p_now, 'index', p_next_index), p_now)
  ON CONFLICT (key) DO UPDATE
     SET value = EXCLUDED.value,
         updated_at = EXCLUDED.updated_at
   WHERE CASE WHEN jsonb_typeof(s.value -> 'sentAt') = 'number'
              THEN (s.value ->> 'sentAt')::numeric
              ELSE 0
         END <= p_now - p_min_gap
  RETURNING true INTO v_claimed;

  IF v_claimed IS NULL THEN
    RETURN false;
  END IF;

  INSERT INTO app_settings (key, value, updated_at)
  VALUES ('chat_timers:' || p_platform || ':mensajes', jsonb_build_object('n', 0), p_now)
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at;

  RETURN true;
END $$;

DO $$
DECLARE
  fn text;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'giveaway_add_comment(integer, jsonb)',
    'tiktok_video_refresh_failed(integer, integer, integer)',
    'chat_timer_claim(text, integer, integer, integer)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', fn);
    BEGIN
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM anon, authenticated', fn);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn);
    EXCEPTION WHEN undefined_object THEN NULL;
    END;
  END LOOP;
END $$;
