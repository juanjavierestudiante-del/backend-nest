-- ============================================================================
-- Business rules not expressible in Prisma (see docs/schema-final.prisma)
-- 22 rules: partial uniques, CHECKs, deferred FK, triggers.
-- Triggers are named trg_<table>_<rule>; functions fn_<table>_<rule>.
-- ============================================================================


-- ============================================================================
-- BLOCK 1 - CHECK constraints (rules 4, 5a, 7, 8)
-- ============================================================================

-- Rule 4: presentation values are positive and minimo is a multiple of salto.
ALTER TABLE "presentacion"
  ADD CONSTRAINT "presentacion_reglas_check"
  CHECK (
    "unidades_referencia" > 0
    AND "salto" > 0
    AND "minimo" > 0
    AND "minimo" % "salto" = 0
  );

-- Rule 5 (part a): exactly one typed value column is filled (the value/type
-- match itself is enforced by a trigger in BLOCK 6, since it needs a lookup).
ALTER TABLE "producto_atributo"
  ADD CONSTRAINT "producto_atributo_un_valor_check"
  CHECK (
    (CASE WHEN "valor_texto" IS NOT NULL THEN 1 ELSE 0 END)
    + (CASE WHEN "valor_numero" IS NOT NULL THEN 1 ELSE 0 END)
    + (CASE WHEN "valor_booleano" IS NOT NULL THEN 1 ELSE 0 END) = 1
  );

-- Rule 7: prices are strictly positive and stock never goes negative.
ALTER TABLE "precio_presentacion"
  ADD CONSTRAINT "precio_presentacion_precio_positivo_check"
  CHECK ("precio_unitario" > 0);

ALTER TABLE "inventario"
  ADD CONSTRAINT "inventario_stock_no_negativo_check"
  CHECK ("stock_actual" >= 0);

-- Rule 8: movement quantity is non-zero; motivo is required for
-- Merma, Ajuste and Conteo.
ALTER TABLE "movimiento_inventario"
  ADD CONSTRAINT "movimiento_inventario_cantidad_no_cero_check"
  CHECK ("cantidad" <> 0);

ALTER TABLE "movimiento_inventario"
  ADD CONSTRAINT "movimiento_inventario_motivo_requerido_check"
  CHECK (
    "tipo" NOT IN ('Merma', 'Ajuste', 'Conteo')
    OR ("motivo" IS NOT NULL AND btrim("motivo") <> '')
  );


-- ============================================================================
-- BLOCK 2 - Partial unique indexes (rules 1, 2, 3)
-- ============================================================================

-- Rule 1: category name is unique among siblings, including the root level
-- (NULL parent). Two partial indexes because NULLs are distinct in a unique
-- index by default.
CREATE UNIQUE INDEX "categoria_raiz_nombre_key"
  ON "categoria" ("nombre")
  WHERE "id_categoria_padre" IS NULL;

CREATE UNIQUE INDEX "categoria_padre_nombre_key"
  ON "categoria" ("id_categoria_padre", "nombre")
  WHERE "id_categoria_padre" IS NOT NULL;

-- Rule 2: at most one active principal presentation per product.
CREATE UNIQUE INDEX "presentacion_principal_activa_key"
  ON "presentacion" ("id_producto")
  WHERE "principal" = true AND "estado" = 'Activo';

-- Rule 3: a product without a principal attribute has only one variant.
-- Such variants always carry id_valor NULL (rule 6, BLOCK 6), so a partial
-- unique index on id_produto for id_valor IS NULL limits them to one.
CREATE UNIQUE INDEX "producto_variante_sin_atributo_key"
  ON "producto_variante" ("id_producto")
  WHERE "id_valor" IS NULL;


-- ============================================================================
-- BLOCK 3 - Deferred circular FK (rule 9)
-- ============================================================================

-- producto.id_lista_principal -> lista_precio is a circular reference: the
-- product and its "Principal" list are created in the same transaction, so the
-- FK must be checked at COMMIT time.
ALTER TABLE "producto"
  DROP CONSTRAINT "producto_id_lista_principal_fkey";

ALTER TABLE "producto"
  ADD CONSTRAINT "producto_id_lista_principal_fkey"
  FOREIGN KEY ("id_lista_principal")
  REFERENCES "lista_precio" ("id_lista_precio")
  ON DELETE RESTRICT
  ON UPDATE CASCADE
  DEFERRABLE INITIALLY DEFERRED;


-- ============================================================================
-- BLOCK 4 - Creation triggers (rules 10, 11, 12)
-- ============================================================================

-- Rule 10: SKU is auto-generated (BEFORE INSERT) as P00000-000 from the
-- product id and the variant ordinal. A manually written SKU is rejected; the
-- application sends "" by default.
CREATE OR REPLACE FUNCTION fn_producto_variante_sku() RETURNS trigger AS $$
DECLARE
  v_ordinal integer;
BEGIN
  IF NEW."sku" IS NOT NULL AND NEW."sku" <> '' THEN
    RAISE EXCEPTION 'El SKU se genera automáticamente; envía "" en lugar de un valor.';
  END IF;

  SELECT COALESCE(COUNT(*), 0) + 1
    INTO v_ordinal
    FROM "producto_variante"
   WHERE "id_producto" = NEW."id_producto";

  NEW."sku" := 'P'
    || lpad(NEW."id_producto"::text, 5, '0')
    || '-'
    || lpad(v_ordinal::text, 3, '0');
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_producto_variante_sku
BEFORE INSERT ON "producto_variante"
FOR EACH ROW EXECUTE FUNCTION fn_producto_variante_sku();

-- Rule 11: creating a product creates its "Principal" list, points the product
-- to it and, when the product has no principal attribute, creates its single
-- variant (list = Principal).
CREATE OR REPLACE FUNCTION fn_producto_crear_principal() RETURNS trigger AS $$
DECLARE
  v_id_lista integer;
BEGIN
  INSERT INTO "lista_precio" ("id_producto", "nombre", "orden", "estado")
  VALUES (NEW."id_producto", 'Principal', 0, 'Activo')
  RETURNING "id_lista_precio" INTO v_id_lista;

  UPDATE "producto"
     SET "id_lista_principal" = v_id_lista
   WHERE "id_producto" = NEW."id_producto";

  IF NEW."id_atributo_principal" IS NULL THEN
    INSERT INTO "producto_variante"
      ("id_producto", "id_valor", "id_lista_precio", "sku")
    VALUES (NEW."id_producto", NULL, v_id_lista, '');
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_producto_crear_principal
AFTER INSERT ON "producto"
FOR EACH ROW EXECUTE FUNCTION fn_producto_crear_principal();

-- Rule 12: creating a variant creates its inventory at 0.
CREATE OR REPLACE FUNCTION fn_producto_variante_inventario() RETURNS trigger AS $$
BEGIN
  INSERT INTO "inventario" ("id_variante", "stock_actual", "stock_minimo")
  VALUES (NEW."id_variante", 0, 0);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_producto_variante_inventario
AFTER INSERT ON "producto_variante"
FOR EACH ROW EXECUTE FUNCTION fn_producto_variante_inventario();


-- ============================================================================
-- BLOCK 5 - Immutability / no hard delete (rules 13, 14)
-- ============================================================================

-- Rule 13: a product's id_atributo_principal never changes after creation.
CREATE OR REPLACE FUNCTION fn_producto_atributo_principal_inmutable() RETURNS trigger AS $$
BEGIN
  IF NEW."id_atributo_principal" IS DISTINCT FROM OLD."id_atributo_principal" THEN
    RAISE EXCEPTION 'id_atributo_principal es inmutable y no puede modificarse.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_producto_atributo_principal_inmutable
BEFORE UPDATE ON "producto"
FOR EACH ROW EXECUTE FUNCTION fn_producto_atributo_principal_inmutable();

-- Rule 14: movimiento_inventario is append-only (no UPDATE, no DELETE).
CREATE OR REPLACE FUNCTION fn_movimiento_inventario_inmutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'movimiento_inventario es inmutable: no admite UPDATE ni DELETE.';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_movimiento_inventario_inmutable
BEFORE UPDATE OR DELETE ON "movimiento_inventario"
FOR EACH ROW EXECUTE FUNCTION fn_movimiento_inventario_inmutable();

-- Rule 14: the SKU cannot be edited.
CREATE OR REPLACE FUNCTION fn_producto_variante_sku_inmutable() RETURNS trigger AS $$
BEGIN
  IF NEW."sku" IS DISTINCT FROM OLD."sku" THEN
    RAISE EXCEPTION 'El SKU no se puede editar.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_producto_variante_sku_inmutable
BEFORE UPDATE ON "producto_variante"
FOR EACH ROW EXECUTE FUNCTION fn_producto_variante_sku_inmutable();

-- Business rule: nothing is hard-deleted, only deactivated. The only exception
-- is cart lines (carrito / carrito_detalle). This blocks physical deletes on
-- the commercial catalog and order tables.
CREATE OR REPLACE FUNCTION fn_bloquear_borrado() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'No se permite borrar registros de %; usa borrado lógico (estado = Inactivo).',
    TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_categoria_no_borrar BEFORE DELETE ON "categoria" FOR EACH ROW EXECUTE FUNCTION fn_bloquear_borrado();
CREATE TRIGGER trg_marca_no_borrar BEFORE DELETE ON "marca" FOR EACH ROW EXECUTE FUNCTION fn_bloquear_borrado();
CREATE TRIGGER trg_atributo_no_borrar BEFORE DELETE ON "atributo" FOR EACH ROW EXECUTE FUNCTION fn_bloquear_borrado();
CREATE TRIGGER trg_valor_atributo_no_borrar BEFORE DELETE ON "valor_atributo" FOR EACH ROW EXECUTE FUNCTION fn_bloquear_borrado();
CREATE TRIGGER trg_producto_no_borrar BEFORE DELETE ON "producto" FOR EACH ROW EXECUTE FUNCTION fn_bloquear_borrado();
CREATE TRIGGER trg_producto_atributo_no_borrar BEFORE DELETE ON "producto_atributo" FOR EACH ROW EXECUTE FUNCTION fn_bloquear_borrado();
CREATE TRIGGER trg_imagen_producto_no_borrar BEFORE DELETE ON "imagen_producto" FOR EACH ROW EXECUTE FUNCTION fn_bloquear_borrado();
CREATE TRIGGER trg_imagen_variante_no_borrar BEFORE DELETE ON "imagen_variante" FOR EACH ROW EXECUTE FUNCTION fn_bloquear_borrado();
CREATE TRIGGER trg_presentacion_no_borrar BEFORE DELETE ON "presentacion" FOR EACH ROW EXECUTE FUNCTION fn_bloquear_borrado();
CREATE TRIGGER trg_lista_precio_no_borrar BEFORE DELETE ON "lista_precio" FOR EACH ROW EXECUTE FUNCTION fn_bloquear_borrado();
CREATE TRIGGER trg_precio_presentacion_no_borrar BEFORE DELETE ON "precio_presentacion" FOR EACH ROW EXECUTE FUNCTION fn_bloquear_borrado();
CREATE TRIGGER trg_producto_variante_no_borrar BEFORE DELETE ON "producto_variante" FOR EACH ROW EXECUTE FUNCTION fn_bloquear_borrado();
CREATE TRIGGER trg_inventario_no_borrar BEFORE DELETE ON "inventario" FOR EACH ROW EXECUTE FUNCTION fn_bloquear_borrado();
CREATE TRIGGER trg_punto_entrega_no_borrar BEFORE DELETE ON "punto_entrega" FOR EACH ROW EXECUTE FUNCTION fn_bloquear_borrado();
CREATE TRIGGER trg_pedido_no_borrar BEFORE DELETE ON "pedido" FOR EACH ROW EXECUTE FUNCTION fn_bloquear_borrado();
CREATE TRIGGER trg_pedido_detalle_no_borrar BEFORE DELETE ON "pedido_detalle" FOR EACH ROW EXECUTE FUNCTION fn_bloquear_borrado();


-- ============================================================================
-- BLOCK 6 - Coherence and deactivation cascade (rules 5b, 6, 15, 16, 17, 18, 19, 21, 22)
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Rule 5 (part b): the filled value column matches atributo.tipo.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_producto_atributo_tipo() RETURNS trigger AS $$
DECLARE
  v_tipo "TipoAtributo";
BEGIN
  SELECT "tipo" INTO v_tipo FROM "atributo" WHERE "id_atributo" = NEW."id_atributo";
  IF v_tipo = 'TEXTO' AND NEW."valor_texto" IS NULL THEN
    RAISE EXCEPTION 'atributo tipo TEXTO requiere valor_texto.';
  ELSIF v_tipo = 'NUMERO' AND NEW."valor_numero" IS NULL THEN
    RAISE EXCEPTION 'atributo tipo NUMERO requiere valor_numero.';
  ELSIF v_tipo = 'BOOLEANO' AND NEW."valor_booleano" IS NULL THEN
    RAISE EXCEPTION 'atributo tipo BOOLEANO requiere valor_booleano.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_producto_atributo_tipo
BEFORE INSERT OR UPDATE ON "producto_atributo"
FOR EACH ROW EXECUTE FUNCTION fn_producto_atributo_tipo();

-- ---------------------------------------------------------------------------
-- Rule 6 + rule 15: variant value and list coherence with its product.
-- id_valor is NOT NULL iff the product has a principal attribute and the value
-- belongs to that attribute; id_lista_precio belongs to the same product.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_producto_variante_coherencia() RETURNS trigger AS $$
DECLARE
  v_id_atributo_principal integer;
  v_id_atributo_valor integer;
  v_prod_lista integer;
BEGIN
  SELECT "id_atributo_principal" INTO v_id_atributo_principal
    FROM "producto" WHERE "id_producto" = NEW."id_producto";

  IF v_id_atributo_principal IS NULL THEN
    IF NEW."id_valor" IS NOT NULL THEN
      RAISE EXCEPTION 'Producto sin atributo principal: la variante debe tener id_valor NULL.';
    END IF;
  ELSE
    IF NEW."id_valor" IS NULL THEN
      RAISE EXCEPTION 'Producto con atributo principal: la variante requiere id_valor.';
    END IF;
    SELECT "id_atributo" INTO v_id_atributo_valor
      FROM "valor_atributo" WHERE "id_valor" = NEW."id_valor";
    IF v_id_atributo_valor IS NULL OR v_id_atributo_valor <> v_id_atributo_principal THEN
      RAISE EXCEPTION 'El valor de la variante no pertenece al atributo principal del producto.';
    END IF;
  END IF;

  SELECT "id_producto" INTO v_prod_lista
    FROM "lista_precio" WHERE "id_lista_precio" = NEW."id_lista_precio";
  IF v_prod_lista IS NULL OR v_prod_lista <> NEW."id_producto" THEN
    RAISE EXCEPTION 'id_lista_precio de la variante debe pertenecer al mismo producto.';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_producto_variante_coherencia
BEFORE INSERT OR UPDATE ON "producto_variante"
FOR EACH ROW EXECUTE FUNCTION fn_producto_variante_coherencia();

-- ---------------------------------------------------------------------------
-- Rule 15: precio_presentacion list and presentation belong to same product.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_precio_presentacion_coherencia() RETURNS trigger AS $$
DECLARE
  v_prod_lista integer;
  v_prod_pres integer;
BEGIN
  SELECT "id_producto" INTO v_prod_lista FROM "lista_precio" WHERE "id_lista_precio" = NEW."id_lista_precio";
  SELECT "id_producto" INTO v_prod_pres FROM "presentacion" WHERE "id_presentacion" = NEW."id_presentacion";
  IF v_prod_lista IS NULL OR v_prod_pres IS NULL OR v_prod_lista <> v_prod_pres THEN
    RAISE EXCEPTION 'La lista y la presentación del precio deben pertenecer al mismo producto.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_precio_presentacion_coherencia
BEFORE INSERT OR UPDATE ON "precio_presentacion"
FOR EACH ROW EXECUTE FUNCTION fn_precio_presentacion_coherencia();

-- ---------------------------------------------------------------------------
-- Rule 15: producto.id_lista_principal points to one of its own lists.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_producto_lista_principal_coherencia() RETURNS trigger AS $$
DECLARE
  v_prod_lista integer;
BEGIN
  IF NEW."id_lista_principal" IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT "id_producto" INTO v_prod_lista
    FROM "lista_precio" WHERE "id_lista_precio" = NEW."id_lista_principal";
  IF v_prod_lista IS NULL OR v_prod_lista <> NEW."id_producto" THEN
    RAISE EXCEPTION 'id_lista_principal debe ser una lista del mismo producto.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_producto_lista_principal_coherencia
BEFORE INSERT OR UPDATE ON "producto"
FOR EACH ROW EXECUTE FUNCTION fn_producto_lista_principal_coherencia();

-- ---------------------------------------------------------------------------
-- Rule 15: order and cart detail rows carry a coherent variant/presentation
-- (and list, for orders) from the same product.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_pedido_detalle_coherencia() RETURNS trigger AS $$
DECLARE
  v_prod_var integer;
  v_prod_pres integer;
  v_prod_lista integer;
BEGIN
  SELECT "id_producto" INTO v_prod_var FROM "producto_variante" WHERE "id_variante" = NEW."id_variante";
  SELECT "id_producto" INTO v_prod_pres FROM "presentacion" WHERE "id_presentacion" = NEW."id_presentacion";
  SELECT "id_producto" INTO v_prod_lista FROM "lista_precio" WHERE "id_lista_precio" = NEW."id_lista_precio";
  IF v_prod_var IS NULL OR v_prod_var <> v_prod_pres OR v_prod_var <> v_prod_lista THEN
    RAISE EXCEPTION 'Variante, presentación y lista de la línea deben pertenecer al mismo producto.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_pedido_detalle_coherencia
BEFORE INSERT OR UPDATE ON "pedido_detalle"
FOR EACH ROW EXECUTE FUNCTION fn_pedido_detalle_coherencia();

CREATE OR REPLACE FUNCTION fn_carrito_detalle_coherencia() RETURNS trigger AS $$
DECLARE
  v_prod_var integer;
  v_prod_pres integer;
BEGIN
  SELECT "id_producto" INTO v_prod_var FROM "producto_variante" WHERE "id_variante" = NEW."id_variante";
  SELECT "id_producto" INTO v_prod_pres FROM "presentacion" WHERE "id_presentacion" = NEW."id_presentacion";
  IF v_prod_var IS NULL OR v_prod_var <> v_prod_pres THEN
    RAISE EXCEPTION 'Variante y presentación de la línea del carrito deben pertenecer al mismo producto.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_carrito_detalle_coherencia
BEFORE INSERT OR UPDATE ON "carrito_detalle"
FOR EACH ROW EXECUTE FUNCTION fn_carrito_detalle_coherencia();

-- ---------------------------------------------------------------------------
-- Rule 16 (part a): the principal list cannot be deactivated while the product
-- is not Inactivo (the deactivation cascade is allowed to turn it off).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_lista_precio_principal_no_desactivar() RETURNS trigger AS $$
DECLARE
  v_prod_estado "EstadoProducto";
BEGIN
  IF NEW."estado" = 'Inactivo' AND OLD."estado" = 'Activo' THEN
    SELECT p."estado" INTO v_prod_estado
      FROM "producto" p
     WHERE p."id_lista_principal" = NEW."id_lista_precio";
    IF v_prod_estado IS NOT NULL AND v_prod_estado <> 'Inactivo' THEN
      RAISE EXCEPTION 'La lista principal no se puede desactivar mientras el producto no esté Inactivo.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_lista_precio_principal_no_desactivar
BEFORE UPDATE ON "lista_precio"
FOR EACH ROW EXECUTE FUNCTION fn_lista_precio_principal_no_desactivar();

-- ---------------------------------------------------------------------------
-- Rule 16 (part b): the principal list must hold an active price for every
-- active presentation of the product. Checked at COMMIT time (deferred
-- constraint triggers) so a product can be created with its lists, prices and
-- presentations inside a single transaction.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_presentacion_cobertura_principal() RETURNS trigger AS $$
DECLARE
  v_id_lista_principal integer;
  v_faltan integer;
BEGIN
  SELECT "id_lista_principal" INTO v_id_lista_principal
    FROM "producto" WHERE "id_producto" = NEW."id_producto";
  IF v_id_lista_principal IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT COUNT(*) INTO v_faltan
    FROM "presentacion" pres
   WHERE pres."id_producto" = NEW."id_producto"
     AND pres."estado" = 'Activo'
     AND NOT EXISTS (
       SELECT 1 FROM "precio_presentacion" pp
        WHERE pp."id_presentacion" = pres."id_presentacion"
          AND pp."id_lista_precio" = v_id_lista_principal
          AND pp."estado" = 'Activo'
     );

  IF v_faltan > 0 THEN
    RAISE EXCEPTION 'La lista principal debe tener precio para toda presentación activa (faltan %).', v_faltan;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER trg_presentacion_cobertura_principal
AFTER INSERT OR UPDATE ON "presentacion"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION fn_presentacion_cobertura_principal();

CREATE OR REPLACE FUNCTION fn_precio_cobertura_principal() RETURNS trigger AS $$
DECLARE
  v_id_producto integer;
  v_id_lista_principal integer;
  v_faltan integer;
BEGIN
  SELECT "id_producto" INTO v_id_producto
    FROM "lista_precio" WHERE "id_lista_precio" = NEW."id_lista_precio";
  IF v_id_producto IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT "id_lista_principal" INTO v_id_lista_principal
    FROM "producto" WHERE "id_producto" = v_id_producto;
  IF v_id_lista_principal IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT COUNT(*) INTO v_faltan
    FROM "presentacion" pres
   WHERE pres."id_producto" = v_id_producto
     AND pres."estado" = 'Activo'
     AND NOT EXISTS (
       SELECT 1 FROM "precio_presentacion" pp
        WHERE pp."id_presentacion" = pres."id_presentacion"
          AND pp."id_lista_precio" = v_id_lista_principal
          AND pp."estado" = 'Activo'
     );

  IF v_faltan > 0 THEN
    RAISE EXCEPTION 'La lista principal debe tener precio para toda presentación activa (faltan %).', v_faltan;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER trg_precio_cobertura_principal
AFTER INSERT OR UPDATE ON "precio_presentacion"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION fn_precio_cobertura_principal();

-- ---------------------------------------------------------------------------
-- Rule 17: parent/child activation guard. A child cannot be Activo while its
-- parent is Inactivo.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_categoria_padre_activo() RETURNS trigger AS $$
DECLARE
  v_estado "EstadoGenerico";
BEGIN
  IF NEW."estado" = 'Activo' AND NEW."id_categoria_padre" IS NOT NULL THEN
    SELECT "estado" INTO v_estado FROM "categoria" WHERE "id_categoria" = NEW."id_categoria_padre";
    IF v_estado = 'Inactivo' THEN
      RAISE EXCEPTION 'No se puede activar una categoría bajo una categoría inactiva.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_categoria_padre_activo
BEFORE INSERT OR UPDATE ON "categoria"
FOR EACH ROW EXECUTE FUNCTION fn_categoria_padre_activo();

CREATE OR REPLACE FUNCTION fn_producto_categoria_activa() RETURNS trigger AS $$
DECLARE
  v_estado "EstadoGenerico";
BEGIN
  IF NEW."estado" = 'Activo' THEN
    SELECT "estado" INTO v_estado FROM "categoria" WHERE "id_categoria" = NEW."id_categoria";
    IF v_estado = 'Inactivo' THEN
      RAISE EXCEPTION 'No se puede activar un producto en una categoría inactiva.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_producto_categoria_activa
BEFORE INSERT OR UPDATE ON "producto"
FOR EACH ROW EXECUTE FUNCTION fn_producto_categoria_activa();

-- Variant / list / presentation / secondary attribute cannot be Activo while
-- their product is Inactivo or Descontinuado.
CREATE OR REPLACE FUNCTION fn_producto_hijo_activo() RETURNS trigger AS $$
DECLARE
  v_estado "EstadoProducto";
BEGIN
  IF NEW."estado" <> 'Activo' THEN
    RETURN NEW;
  END IF;
  SELECT "estado" INTO v_estado FROM "producto" WHERE "id_producto" = NEW."id_producto";
  IF v_estado IN ('Inactivo', 'Descontinuado') THEN
    RAISE EXCEPTION 'No se puede activar un registro bajo un producto inactivo o descontinuado.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_producto_variante_hijo_activo BEFORE INSERT OR UPDATE ON "producto_variante" FOR EACH ROW EXECUTE FUNCTION fn_producto_hijo_activo();
CREATE TRIGGER trg_lista_precio_hijo_activo BEFORE INSERT OR UPDATE ON "lista_precio" FOR EACH ROW EXECUTE FUNCTION fn_producto_hijo_activo();
CREATE TRIGGER trg_presentacion_hijo_activo BEFORE INSERT OR UPDATE ON "presentacion" FOR EACH ROW EXECUTE FUNCTION fn_producto_hijo_activo();
CREATE TRIGGER trg_producto_atributo_hijo_activo BEFORE INSERT OR UPDATE ON "producto_atributo" FOR EACH ROW EXECUTE FUNCTION fn_producto_hijo_activo();

-- A price cannot be Activo while its list or presentation is Inactivo.
CREATE OR REPLACE FUNCTION fn_precio_padre_activo() RETURNS trigger AS $$
DECLARE
  v_lista "EstadoGenerico";
  v_pres "EstadoGenerico";
BEGIN
  IF NEW."estado" <> 'Activo' THEN
    RETURN NEW;
  END IF;
  SELECT "estado" INTO v_lista FROM "lista_precio" WHERE "id_lista_precio" = NEW."id_lista_precio";
  SELECT "estado" INTO v_pres FROM "presentacion" WHERE "id_presentacion" = NEW."id_presentacion";
  IF v_lista = 'Inactivo' OR v_pres = 'Inactivo' THEN
    RAISE EXCEPTION 'No se puede activar un precio bajo una lista o presentación inactiva.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_precio_padre_activo
BEFORE INSERT OR UPDATE ON "precio_presentacion"
FOR EACH ROW EXECUTE FUNCTION fn_precio_padre_activo();

-- ---------------------------------------------------------------------------
-- Rule 17: cascade deactivation downward.
--   categoria -> subcategorias -> productos -> {variantes, listas,
--   presentaciones, precios, producto_atributo}.
--   presentacion -> its precios.  lista -> its precios.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_categoria_cascada_desactivacion() RETURNS trigger AS $$
BEGIN
  IF NEW."estado" = 'Inactivo' AND OLD."estado" = 'Activo' THEN
    UPDATE "categoria" SET "estado" = 'Inactivo'
     WHERE "id_categoria_padre" = NEW."id_categoria" AND "estado" = 'Activo';
    UPDATE "producto" SET "estado" = 'Inactivo'
     WHERE "id_categoria" = NEW."id_categoria" AND "estado" <> 'Inactivo';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_categoria_cascada_desactivacion
AFTER UPDATE ON "categoria"
FOR EACH ROW EXECUTE FUNCTION fn_categoria_cascada_desactivacion();

CREATE OR REPLACE FUNCTION fn_producto_cascada_desactivacion() RETURNS trigger AS $$
BEGIN
  IF NEW."estado" = 'Inactivo' AND OLD."estado" IS DISTINCT FROM 'Inactivo' THEN
    UPDATE "producto_variante" SET "estado" = 'Inactivo'
     WHERE "id_producto" = NEW."id_producto" AND "estado" = 'Activo';
    UPDATE "lista_precio" SET "estado" = 'Inactivo'
     WHERE "id_producto" = NEW."id_producto" AND "estado" = 'Activo';
    UPDATE "presentacion" SET "estado" = 'Inactivo'
     WHERE "id_producto" = NEW."id_producto" AND "estado" = 'Activo';
    UPDATE "producto_atributo" SET "estado" = 'Inactivo'
     WHERE "id_producto" = NEW."id_producto" AND "estado" = 'Activo';
    UPDATE "precio_presentacion" SET "estado" = 'Inactivo'
     WHERE "estado" = 'Activo'
       AND (
         "id_lista_precio" IN (SELECT "id_lista_precio" FROM "lista_precio" WHERE "id_producto" = NEW."id_producto")
         OR "id_presentacion" IN (SELECT "id_presentacion" FROM "presentacion" WHERE "id_producto" = NEW."id_producto")
       );
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_producto_cascada_desactivacion
AFTER UPDATE ON "producto"
FOR EACH ROW EXECUTE FUNCTION fn_producto_cascada_desactivacion();

CREATE OR REPLACE FUNCTION fn_presentacion_cascada_desactivacion() RETURNS trigger AS $$
BEGIN
  IF NEW."estado" = 'Inactivo' AND OLD."estado" = 'Activo' THEN
    UPDATE "precio_presentacion" SET "estado" = 'Inactivo'
     WHERE "id_presentacion" = NEW."id_presentacion" AND "estado" = 'Activo';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_presentacion_cascada_desactivacion
AFTER UPDATE ON "presentacion"
FOR EACH ROW EXECUTE FUNCTION fn_presentacion_cascada_desactivacion();

CREATE OR REPLACE FUNCTION fn_lista_cascada_desactivacion() RETURNS trigger AS $$
BEGIN
  IF NEW."estado" = 'Inactivo' AND OLD."estado" = 'Activo' THEN
    UPDATE "precio_presentacion" SET "estado" = 'Inactivo'
     WHERE "id_lista_precio" = NEW."id_lista_precio" AND "estado" = 'Activo';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_lista_cascada_desactivacion
AFTER UPDATE ON "lista_precio"
FOR EACH ROW EXECUTE FUNCTION fn_lista_cascada_desactivacion();

-- ---------------------------------------------------------------------------
-- Rule 18: a product can only become Activo when it has at least one active
-- presentation with an active price in its principal list.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_producto_activar_requisitos() RETURNS trigger AS $$
DECLARE
  v_count integer;
BEGIN
  IF NEW."estado" = 'Activo' AND OLD."estado" IS DISTINCT FROM 'Activo' THEN
    SELECT COUNT(*) INTO v_count
      FROM "presentacion" pres
      JOIN "precio_presentacion" pp
        ON pp."id_presentacion" = pres."id_presentacion" AND pp."estado" = 'Activo'
     WHERE pres."id_producto" = NEW."id_producto"
       AND pres."estado" = 'Activo'
       AND pp."id_lista_precio" = NEW."id_lista_principal";
    IF v_count = 0 THEN
      RAISE EXCEPTION 'El producto solo puede activarse con al menos una presentación activa con precio en la lista principal.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_producto_activar_requisitos
BEFORE UPDATE ON "producto"
FOR EACH ROW EXECUTE FUNCTION fn_producto_activar_requisitos();

-- ---------------------------------------------------------------------------
-- Rule 19: products only hang from leaf categories, and a category with
-- products cannot have children.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_producto_categoria_hoja() RETURNS trigger AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "categoria" WHERE "id_categoria_padre" = NEW."id_categoria") THEN
    RAISE EXCEPTION 'Los productos solo pueden colgar de categorías hoja (sin subcategorías).';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_producto_categoria_hoja
BEFORE INSERT OR UPDATE ON "producto"
FOR EACH ROW EXECUTE FUNCTION fn_producto_categoria_hoja();

CREATE OR REPLACE FUNCTION fn_categoria_padre_sin_productos() RETURNS trigger AS $$
BEGIN
  IF NEW."id_categoria_padre" IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM "producto" WHERE "id_categoria" = NEW."id_categoria_padre") THEN
      RAISE EXCEPTION 'Una categoría con productos no admite subcategorías.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_categoria_padre_sin_productos
BEFORE INSERT OR UPDATE ON "categoria"
FOR EACH ROW EXECUTE FUNCTION fn_categoria_padre_sin_productos();

-- ---------------------------------------------------------------------------
-- Rule 21: pedido.total equals the sum of its line totals. Checked at COMMIT
-- time so the order header, its lines and the total can be written in any
-- order inside one transaction.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_pedido_total_coherente() RETURNS trigger AS $$
DECLARE
  v_total numeric(10, 2);
  v_suma numeric(10, 2);
BEGIN
  SELECT "total" INTO v_total FROM "pedido" WHERE "id_pedido" = NEW."id_pedido";
  IF v_total IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT COALESCE(SUM("total_linea"), 0) INTO v_suma
    FROM "pedido_detalle" WHERE "id_pedido" = NEW."id_pedido";
  IF v_total <> v_suma THEN
    RAISE EXCEPTION 'pedido.total (%) debe ser igual a la suma de pedido_detalle.total_linea (%).', v_total, v_suma;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER trg_pedido_total_coherente
AFTER INSERT OR UPDATE ON "pedido"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION fn_pedido_total_coherente();

CREATE CONSTRAINT TRIGGER trg_pedido_detalle_total_coherente
AFTER INSERT OR UPDATE ON "pedido_detalle"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION fn_pedido_total_coherente();

-- ---------------------------------------------------------------------------
-- Rule 22: an inactive variant only accepts Ajuste and Merma movements.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_movimiento_variante_inactiva() RETURNS trigger AS $$
DECLARE
  v_estado "EstadoGenerico";
BEGIN
  SELECT "estado" INTO v_estado FROM "producto_variante" WHERE "id_variante" = NEW."id_variante";
  IF v_estado = 'Inactivo' AND NEW."tipo" NOT IN ('Ajuste', 'Merma') THEN
    RAISE EXCEPTION 'Una variante inactiva solo admite movimientos de Ajuste o Merma.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_movimiento_variante_inactiva
BEFORE INSERT ON "movimiento_inventario"
FOR EACH ROW EXECUTE FUNCTION fn_movimiento_variante_inactiva();
