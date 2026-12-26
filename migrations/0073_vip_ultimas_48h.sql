-- 0073 · Premios VIP: solo en las últimas 48 h de la temporada (26 dic 2026).
--
-- Aplicar a mano en el SQL editor de Supabase. Se puede ejecutar más de una vez.
-- No toca datos existentes: solo crea (o reemplaza) dos funciones.
--
-- Qué cambia: un premio VIP (products.currency = 'vip') ya no se abre en su
-- fecha «disponible desde», sino solo en las últimas 48 h de la temporada.
-- La temporada cierra al cambiar de mes a las 00:00 hora de Andorra, así que
-- la ventana va desde las 00:00 (Andorra) del penúltimo día del mes hasta las
-- 00:00 del día 1. Ejemplo: diciembre de 2026 abre el 30/12 a las 00:00 de
-- Andorra (29/12 23:00 UTC) y cierra el 1/1/2027 a las 00:00 de Andorra.
-- La ventana se cuenta en el reloj de Andorra: si el cambio de hora cae en esos
-- dos días (último domingo de marzo u octubre en día 30 o 31), dura 47 o 49 h.
--
--   · vip_window_opens_at(p_now): inicio de la ventana del mes en curso
--     (Andorra) en segundos Unix. Nueva.
--   · vip_product_state(p_available_from, p_now): misma firma. Ahora ignora
--     p_available_from y devuelve 'open' dentro de la ventana y 'upcoming'
--     fuera. Ya no devuelve 'no_date' ni 'missed'.
--
-- place_bid y shop_open_state no cambian: siguen llamando a vip_product_state.
-- place_bid solo la mira al ABRIR una puja (primera oferta), así que una puja
-- VIP ya abierta sigue aceptando pujas hasta que termina aunque acabe la
-- ventana. auction_opening_blocked sigue igual: el último día, desde las 23:00,
-- no se abre ninguna puja (tampoco VIP). Los premios normales no cambian.
--
-- El back calcula la misma ventana en JS (vipWindow en
-- src/app/utils/shop/schema.ts) por si esta migración aún no está aplicada.

SET search_path TO public;

-- Inicio de la ventana VIP del mes de Andorra en el que cae p_now: las 00:00
-- (Andorra) del penúltimo día de ese mes.
CREATE OR REPLACE FUNCTION vip_window_opens_at(p_now integer) RETURNS integer
LANGUAGE sql STABLE
SET search_path FROM CURRENT
AS $$
  SELECT extract(epoch FROM (
           (date_trunc('month', to_timestamp(p_now) AT TIME ZONE 'Europe/Andorra')
              + interval '1 month' - interval '2 days')
           AT TIME ZONE 'Europe/Andorra'))::integer
$$;

-- Estado de apertura de un premio VIP: 'open' dentro de la ventana del mes en
-- curso (desde vip_window_opens_at hasta el cambio de mes), 'upcoming' fuera.
-- p_available_from se ignora: se mantiene para no cambiar la firma.
CREATE OR REPLACE FUNCTION vip_product_state(p_available_from integer, p_now integer) RETURNS text
LANGUAGE sql STABLE
SET search_path FROM CURRENT
AS $$
  SELECT CASE WHEN p_now >= vip_window_opens_at(p_now) THEN 'open' ELSE 'upcoming' END
$$;

DO $$
DECLARE
  fn text;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'vip_window_opens_at(integer)',
    'vip_product_state(integer, integer)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', fn);
    BEGIN
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM anon, authenticated', fn);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn);
    EXCEPTION WHEN undefined_object THEN NULL;
    END;
  END LOOP;
END $$;
