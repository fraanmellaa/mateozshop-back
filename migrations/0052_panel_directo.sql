-- 0052 · Panel del directo para MateoZ y sus mods (1 dic 2026).
--
-- Aplicar a mano en el SQL editor de Supabase, DESPUÉS de la 0051. Se puede
-- ejecutar más de una vez. No toca nada de lo que hay.
--
-- Para qué: la página `/directo` del panel, con solo lo que se toca en directo
-- (el «¿cuánto paga el bono?», las predicciones con puntos y las lluvias).
-- MateoZ se la da a un mod sin darle acceso al resto del panel.
--
--  · `panel_mods`: los mods que pueden entrar. La contraseña se guarda con hash
--    (scrypt con sal), nunca en claro. Desactivar a uno le corta la sesión al
--    momento: `activo` se mira en cada petición.
--  · `panel_acciones`: quién ha hecho qué desde el panel del directo.
--  · `panel_login_intentos`: fallos seguidos de login por usuario e IP (la
--    clave es un hash de los dos, no se guardan tal cual). Tras 5 fallos
--    seguidos, 15 minutos de bloqueo.
--  · `stream_prediction_preview`: quién ganaría el «¿cuánto paga?» con un
--    resultado, sin tocar nada (la vista previa antes de confirmar). Mismo
--    criterio que al pagar.
--  · `stream_points_given_today`: lo repartido hoy en lluvias (para enseñar
--    cuánto queda del tope diario).
--
-- Sin esta migración el panel de admin funciona igual; `/directo` no deja
-- entrar a ningún mod y no apunta las acciones.

SET search_path TO public;

-- ═════════════════════ tablas ═════════════════════

CREATE TABLE IF NOT EXISTS panel_mods (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  usuario text NOT NULL CHECK (usuario ~ '^[a-z0-9_.-]{3,32}$'),
  password_hash text NOT NULL,
  activo boolean NOT NULL DEFAULT true,
  creado_en integer NOT NULL,
  ultimo_acceso integer
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_panel_mods_usuario ON panel_mods (usuario);
ALTER TABLE panel_mods ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS panel_acciones (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  quien text NOT NULL,
  rol text NOT NULL CHECK (rol IN ('admin', 'mod')),
  accion text NOT NULL CHECK (char_length(accion) BETWEEN 1 AND 60),
  datos jsonb NOT NULL DEFAULT '{}'::jsonb,
  creado_en integer NOT NULL
);
ALTER TABLE panel_acciones ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS panel_login_intentos (
  clave text PRIMARY KEY,
  fallos integer NOT NULL DEFAULT 0,
  bloqueado_hasta integer NOT NULL DEFAULT 0,
  actualizado_en integer NOT NULL
);
ALTER TABLE panel_login_intentos ENABLE ROW LEVEL SECURITY;

-- ═════════════════════ registro de acciones ═════════════════════

-- Apunta una acción del panel del directo y devuelve su id. Tira las de más de 90 días.
CREATE OR REPLACE FUNCTION panel_accion_add(p_quien text, p_rol text, p_accion text, p_datos jsonb) RETURNS bigint
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $$
DECLARE
  v_now integer := extract(epoch FROM now())::integer;
  v_id bigint;
BEGIN
  IF p_quien IS NULL OR btrim(p_quien) = '' OR p_rol IS NULL OR p_rol NOT IN ('admin', 'mod')
     OR p_accion IS NULL OR char_length(p_accion) < 1 OR char_length(p_accion) > 60 THEN
    RAISE EXCEPTION 'INVALID_ACTION';
  END IF;
  DELETE FROM panel_acciones WHERE creado_en < v_now - 90 * 86400;
  INSERT INTO panel_acciones (quien, rol, accion, datos, creado_en)
  VALUES (btrim(p_quien), p_rol, p_accion, COALESCE(p_datos, '{}'::jsonb), v_now)
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- ═════════════════════ bloqueo del login ═════════════════════

-- Segundos que le quedan de bloqueo a esa clave (0 = puede intentarlo).
CREATE OR REPLACE FUNCTION panel_login_blocked(p_key text) RETURNS integer
LANGUAGE sql STABLE
SET search_path FROM CURRENT
AS $$
  SELECT COALESCE((
    SELECT GREATEST(bloqueado_hasta - extract(epoch FROM now())::integer, 0)
      FROM panel_login_intentos WHERE clave = p_key
  ), 0)
$$;

-- Apunta un fallo. Al llegar a `p_max` fallos seguidos bloquea `p_block_seconds`
-- y devuelve los segundos de bloqueo; si aún no, 0. Los fallos de hace más de
-- `p_block_seconds` ya no cuentan como seguidos.
CREATE OR REPLACE FUNCTION panel_login_failed(
  p_key text, p_max integer DEFAULT 5, p_block_seconds integer DEFAULT 900
) RETURNS integer
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $$
DECLARE
  v_now integer := extract(epoch FROM now())::integer;
  v_fallos integer;
BEGIN
  IF p_key IS NULL OR char_length(p_key) < 8 OR p_max IS NULL OR p_max < 1
     OR p_block_seconds IS NULL OR p_block_seconds < 1 THEN
    RAISE EXCEPTION 'INVALID_LOGIN_KEY';
  END IF;
  -- Limpieza: lo que lleva un día sin tocarse ya no sirve.
  DELETE FROM panel_login_intentos WHERE actualizado_en < v_now - 86400;

  INSERT INTO panel_login_intentos AS t (clave, fallos, actualizado_en)
  VALUES (p_key, 1, v_now)
  ON CONFLICT (clave) DO UPDATE
    SET fallos = CASE WHEN t.actualizado_en < v_now - p_block_seconds THEN 1 ELSE t.fallos + 1 END,
        actualizado_en = v_now
  RETURNING fallos INTO v_fallos;

  IF v_fallos >= p_max THEN
    UPDATE panel_login_intentos
       SET fallos = 0, bloqueado_hasta = v_now + p_block_seconds
     WHERE clave = p_key;
    RETURN p_block_seconds;
  END IF;
  RETURN 0;
END $$;

-- Login correcto: se olvidan los fallos de esa clave.
CREATE OR REPLACE FUNCTION panel_login_ok(p_key text) RETURNS void
LANGUAGE sql
SET search_path FROM CURRENT
AS $$
  DELETE FROM panel_login_intentos WHERE clave = p_key
$$;

-- ═════════════════════ lecturas del panel ═════════════════════

-- Quién ganaría la predicción de número con ese resultado: el voto más cercano
-- y, si empatan, el primero (los baneados y las cuentas borradas no ganan).
-- Mismo criterio que stream_prediction_resolve. No cambia nada. NULL si no ha
-- votado nadie que pueda ganar. Solo nombre, origen y número: nada personal.
CREATE OR REPLACE FUNCTION stream_prediction_preview(p_prediction_id bigint, p_number numeric) RETURNS jsonb
LANGUAGE sql STABLE
SET search_path FROM CURRENT
AS $$
  SELECT (
    SELECT jsonb_build_object('name', stream_origin_name(v.user_id, v.origin), 'origin', v.origin,
                              'number', v.number_value)
      FROM stream_prediction_votes v
      JOIN users u ON u.id = v.user_id
      JOIN stream_predictions p ON p.id = v.prediction_id
     WHERE v.prediction_id = p_prediction_id AND p.kind = 'number' AND v.number_value IS NOT NULL
       AND NOT COALESCE(u.is_banned, false) AND u.deleted_at IS NULL
     ORDER BY abs(v.number_value - round(p_number, 2)), v.id
     LIMIT 1
  )
$$;

-- Puntos por persona repartidos hoy (día de Andorra) entre lluvias, big wins y
-- max wins: lo que cuenta para el tope diario de la 0048.
CREATE OR REPLACE FUNCTION stream_points_given_today() RETURNS integer
LANGUAGE sql STABLE
SET search_path FROM CURRENT
AS $$
  SELECT COALESCE(sum(points), 0)::integer
    FROM rain_events
   WHERE created_at >= extract(epoch FROM (
           date_trunc('day', now() AT TIME ZONE 'Europe/Andorra') AT TIME ZONE 'Europe/Andorra'
         ))::integer
$$;

-- ═════════════════════ permisos ═════════════════════

-- Solo el servidor (service_role).
DO $$
DECLARE
  fn text;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'panel_accion_add(text, text, text, jsonb)',
    'panel_login_blocked(text)',
    'panel_login_failed(text, integer, integer)',
    'panel_login_ok(text)',
    'stream_prediction_preview(bigint, numeric)',
    'stream_points_given_today()'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', fn);
    BEGIN
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM anon, authenticated', fn);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn);
    EXCEPTION WHEN undefined_object THEN NULL; -- roles de Supabase ausentes
    END;
  END LOOP;
END $$;

DO $$ BEGIN
  REVOKE ALL ON TABLE panel_mods, panel_acciones, panel_login_intentos FROM anon, authenticated;
EXCEPTION WHEN undefined_object THEN NULL; END $$;

NOTIFY pgrst, 'reload schema';
