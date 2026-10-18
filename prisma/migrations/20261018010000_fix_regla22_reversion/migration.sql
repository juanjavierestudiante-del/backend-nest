-- Rule 22 (adjusted): an inactive variant only accepts Ajuste, Merma and
-- ReversionCancelacion. Reversing a sale returns stock that already left;
-- it is not selling the variant. Covers direct deactivation and cascade.
CREATE OR REPLACE FUNCTION public.fn_movimiento_variante_inactiva()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_estado "EstadoGenerico";
BEGIN
  SELECT "estado" INTO v_estado FROM "producto_variante" WHERE "id_variante" = NEW."id_variante";
  IF v_estado = 'Inactivo'
     AND NEW."tipo" NOT IN ('Ajuste', 'Merma', 'ReversionCancelacion') THEN
    RAISE EXCEPTION 'Una variante inactiva solo admite movimientos de Ajuste, Merma o ReversionCancelacion.';
  END IF;
  RETURN NEW;
END;
$function$;
