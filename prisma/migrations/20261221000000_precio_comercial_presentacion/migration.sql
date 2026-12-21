-- Precio comercial como fuente de verdad de precio_presentacion.
-- precio_unitario se conserva como referencia derivada con 4 decimales.

ALTER TABLE "precio_presentacion"
  ADD COLUMN "precio_comercial" DECIMAL(12,4);

UPDATE "precio_presentacion" pp
   SET "precio_comercial" = CASE
         WHEN pres."unidades_referencia" > 1
          AND pres."salto" % pres."unidades_referencia" = 0
          AND pres."minimo" % pres."unidades_referencia" = 0
           THEN pp."precio_unitario" * pres."unidades_referencia"
         ELSE pp."precio_unitario"
       END
  FROM "presentacion" pres
 WHERE pres."id_presentacion" = pp."id_presentacion";

ALTER TABLE "precio_presentacion"
  ALTER COLUMN "precio_comercial" SET NOT NULL;

ALTER TABLE "precio_presentacion"
  ADD CONSTRAINT "precio_presentacion_precio_comercial_positivo_check"
  CHECK ("precio_comercial" > 0);

-- Instantáneas de pedidos nuevos. Los pedidos históricos quedan en NULL.
ALTER TABLE "pedido_detalle"
  ADD COLUMN "precio_comercial" DECIMAL(12,4),
  ADD COLUMN "unidades_referencia" INTEGER;
