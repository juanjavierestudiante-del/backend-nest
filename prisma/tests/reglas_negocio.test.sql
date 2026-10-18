-- ============================================================================
-- Smoke tests for the business-rules migration (20261018005402_reglas_negocio).
--
-- Usage (on a throwaway branch with BOTH migrations applied):
--   psql "$DIRECT_URL" -v ON_ERROR_STOP=1 -f prisma/tests/reglas_negocio.test.sql
--
-- The script is fully transactional (BEGIN ... ROLLBACK) and leaves no data.
-- It records every case in pg_temp.resultados and raises at the end if any
-- case failed, so psql exits non-zero. Comments in English per AGENTS.md.
-- ============================================================================

BEGIN;

CREATE TEMP TABLE resultados (
  id       serial PRIMARY KEY,
  prueba   text,
  esperado text,
  real     text,
  estado   text
);

-- Assert that a statement fails (expected business-rule violation).
CREATE FUNCTION pg_temp.expect_fail(p_prueba text, p_esperado text, p_sql text)
RETURNS void AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN others THEN
    INSERT INTO pg_temp.resultados (prueba, esperado, real, estado)
      VALUES (p_prueba, p_esperado, SQLERRM, 'OK (falló como se esperaba)');
    RETURN;
  END;
  INSERT INTO pg_temp.resultados (prueba, esperado, real, estado)
    VALUES (p_prueba, p_esperado, 'la sentencia tuvo éxito', 'FALLO (debía fallar)');
END;
$$ LANGUAGE plpgsql;

-- Assert that a statement succeeds.
CREATE FUNCTION pg_temp.expect_ok(p_prueba text, p_esperado text, p_sql text)
RETURNS void AS $$
BEGIN
  EXECUTE p_sql;
  INSERT INTO pg_temp.resultados (prueba, esperado, real, estado)
    VALUES (p_prueba, p_esperado, 'éxito', 'OK');
EXCEPTION WHEN others THEN
  INSERT INTO pg_temp.resultados (prueba, esperado, real, estado)
    VALUES (p_prueba, p_esperado, SQLERRM, 'FALLO (debía funcionar)');
END;
$$ LANGUAGE plpgsql;

DO $$
DECLARE
  v_cat_id     int;
  v_prod_id    int;
  v_lista_id   int;
  v_var_id     int;
  v_usr_id     int;
  v_mov_id     int;
  v_pres_id    int;
  v_carrito_id int;
  v_linea_id   int;
  v_sku        text;
  v_patron     text;
  v_listas     int;
  v_vars       int;
  v_stock      int;
  v_ok         boolean;
BEGIN
  -- ------------------------------------------------------------------
  -- Setup: leaf category, product without principal attribute, user.
  -- Creating the product fires rules 11 and 12.
  -- ------------------------------------------------------------------
  INSERT INTO categoria (nombre, slug)
    VALUES ('Test Reglas', 'test-reglas-cat') RETURNING id_categoria INTO v_cat_id;

  INSERT INTO producto (id_categoria, nombre, slug)
    VALUES (v_cat_id, 'Test Reglas Prod', 'test-reglas-prod') RETURNING id_producto INTO v_prod_id;

  SELECT id_lista_principal INTO v_lista_id FROM producto WHERE id_producto = v_prod_id;
  SELECT id_variante INTO v_var_id
    FROM producto_variante WHERE id_producto = v_prod_id AND id_valor IS NULL;

  INSERT INTO usuario (nombre, email)
    VALUES ('Smoke Suite', 'smoke-suite@example.com') RETURNING id_usuario INTO v_usr_id;

  -- ------------------------------------------------------------------
  -- (a) Rules 11 + 12: product creation side effects.
  -- ------------------------------------------------------------------
  SELECT count(*) INTO v_listas FROM lista_precio
    WHERE id_producto = v_prod_id AND nombre = 'Principal';
  SELECT count(*) INTO v_vars FROM producto_variante
    WHERE id_producto = v_prod_id AND id_valor IS NULL;
  SELECT sku INTO v_sku FROM producto_variante WHERE id_variante = v_var_id;
  SELECT stock_actual INTO v_stock FROM inventario WHERE id_variante = v_var_id;
  v_patron := 'P' || lpad(v_prod_id::text, 5, '0') || '-001';
  v_ok := v_lista_id IS NOT NULL AND v_listas = 1 AND v_vars = 1
          AND v_sku = v_patron AND v_stock = 0;

  INSERT INTO pg_temp.resultados (prueba, esperado, real, estado) VALUES (
    'a. Crear producto sin atributo principal (reglas 11, 12)',
    'lista Principal + id_lista_principal + 1 variante id_valor NULL + SKU + inventario 0',
    format('id_lista=%s, variantes=%s, sku=%s, stock=%s', v_lista_id, v_vars, v_sku, v_stock),
    CASE WHEN v_ok THEN 'OK' ELSE 'FALLO' END
  );

  -- ------------------------------------------------------------------
  -- (b) Rule 19: a category with products cannot have children.
  -- ------------------------------------------------------------------
  PERFORM pg_temp.expect_fail(
    'b. Regla 19: subcategoría de una categoría con productos',
    'excepción',
    format('INSERT INTO categoria (id_categoria_padre, nombre, slug) VALUES (%s, %L, %L)',
           v_cat_id, 'zz-hija', 'test-reglas-hija')
  );

  -- ------------------------------------------------------------------
  -- (c) Rule 10: a manually written SKU is rejected.
  -- ------------------------------------------------------------------
  PERFORM pg_temp.expect_fail(
    'c. Regla 10: SKU manual en producto_variante',
    'excepción',
    format('INSERT INTO producto_variante (id_producto, id_lista_precio, sku) VALUES (%s, %s, %L)',
           v_prod_id, v_lista_id, 'MANUAL-1')
  );

  -- ------------------------------------------------------------------
  -- (d) Rule 7: stock cannot go negative.
  -- ------------------------------------------------------------------
  PERFORM pg_temp.expect_fail(
    'd. Regla 7: stock_actual negativo',
    'excepción (check)',
    format('UPDATE inventario SET stock_actual = -1 WHERE id_variante = %s', v_var_id)
  );

  -- ------------------------------------------------------------------
  -- (e) Rule 14: movimiento_inventario is append-only.
  -- ------------------------------------------------------------------
  INSERT INTO movimiento_inventario
    (id_variante, id_usuario, tipo, cantidad, stock_anterior, stock_nuevo, motivo)
    VALUES (v_var_id, v_usr_id, 'Ajuste', 1, 0, 1, 'suite')
    RETURNING id_movimiento INTO v_mov_id;

  PERFORM pg_temp.expect_fail(
    'e1. Regla 14: UPDATE de movimiento_inventario',
    'excepción',
    format('UPDATE movimiento_inventario SET cantidad = 2 WHERE id_movimiento = %s', v_mov_id)
  );
  PERFORM pg_temp.expect_fail(
    'e2. Regla 14: DELETE de movimiento_inventario',
    'excepción',
    format('DELETE FROM movimiento_inventario WHERE id_movimiento = %s', v_mov_id)
  );

  -- ------------------------------------------------------------------
  -- (f) Rule 18: cannot activate a product without an active presentation
  --     with a price in the principal list.
  -- ------------------------------------------------------------------
  PERFORM pg_temp.expect_fail(
    'f. Regla 18: activar producto sin presentación/precio',
    'excepción',
    format('UPDATE producto SET estado = ''Activo'' WHERE id_producto = %s', v_prod_id)
  );

  -- ------------------------------------------------------------------
  -- Setup for (g): a presentation with a price (rules 16b deferred).
  -- ------------------------------------------------------------------
  INSERT INTO presentacion (id_producto, nombre, unidades_referencia, salto, minimo, principal)
    VALUES (v_prod_id, 'Unidad', 10, 10, 10, true) RETURNING id_presentacion INTO v_pres_id;

  INSERT INTO precio_presentacion (id_lista_precio, id_presentacion, precio_unitario)
    VALUES (v_lista_id, v_pres_id, 5.0000);

  -- Now rule 18 should allow activation.
  PERFORM pg_temp.expect_ok(
    'f2. Regla 18: activar con presentación activa y precio en lista principal',
    'éxito',
    format('UPDATE producto SET estado = ''Activo'' WHERE id_producto = %s', v_prod_id)
  );

  -- ------------------------------------------------------------------
  -- Setup for (g): cart and one cart line.
  -- ------------------------------------------------------------------
  INSERT INTO carrito (id_usuario) VALUES (v_usr_id) RETURNING id_carrito INTO v_carrito_id;
  INSERT INTO carrito_detalle (id_carrito, id_variante, id_presentacion, cantidad)
    VALUES (v_carrito_id, v_var_id, v_pres_id, 5) RETURNING id_detalle INTO v_linea_id;

  -- ------------------------------------------------------------------
  -- (g) Nothing is hard-deleted, except cart lines.
  -- ------------------------------------------------------------------
  PERFORM pg_temp.expect_fail(
    'g1. Borrado físico de categoria',
    'excepción',
    format('DELETE FROM categoria WHERE id_categoria = %s', v_cat_id)
  );
  PERFORM pg_temp.expect_ok(
    'g2. DELETE de una línea de carrito_detalle',
    'éxito',
    format('DELETE FROM carrito_detalle WHERE id_detalle = %s', v_linea_id)
  );

  -- ------------------------------------------------------------------
  -- (h) Rule 22 (adjusted): an inactive variant only accepts Ajuste,
  --     Merma and ReversionCancelacion. Venta and Compra stay blocked.
  -- ------------------------------------------------------------------
  UPDATE producto_variante SET estado = 'Inactivo' WHERE id_variante = v_var_id;

  PERFORM pg_temp.expect_fail(
    'h. Regla 22: variante Inactiva + movimiento Venta',
    'excepción',
    format('INSERT INTO movimiento_inventario (id_variante, id_usuario, tipo, cantidad, stock_anterior, stock_nuevo) VALUES (%s, %s, %L, -1, 0, -1)',
           v_var_id, v_usr_id, 'Venta')
  );

  PERFORM pg_temp.expect_fail(
    'h2. Regla 22: variante Inactiva + movimiento Compra',
    'excepción',
    format('INSERT INTO movimiento_inventario (id_variante, id_usuario, tipo, cantidad, stock_anterior, stock_nuevo) VALUES (%s, %s, %L, 1, 0, 1)',
           v_var_id, v_usr_id, 'Compra')
  );

  PERFORM pg_temp.expect_ok(
    'h3. Regla 22: variante Inactiva + ReversionCancelacion',
    'éxito',
    format('INSERT INTO movimiento_inventario (id_variante, id_usuario, tipo, cantidad, stock_anterior, stock_nuevo) VALUES (%s, %s, %L, 1, 0, 1)',
           v_var_id, v_usr_id, 'ReversionCancelacion')
  );

  PERFORM pg_temp.expect_ok(
    'h4. Regla 22: variante Inactiva + Ajuste (con motivo)',
    'éxito',
    format('INSERT INTO movimiento_inventario (id_variante, id_usuario, tipo, cantidad, stock_anterior, stock_nuevo, motivo) VALUES (%s, %s, %L, 1, 0, 1, %L)',
           v_var_id, v_usr_id, 'Ajuste', 'suite')
  );
END $$;

-- Report.
SELECT prueba, esperado, real, estado
  FROM pg_temp.resultados ORDER BY id;

-- Fail the whole run (and psql with ON_ERROR_STOP) if any case failed.
DO $$
DECLARE
  v_fallos int;
  v_total  int;
BEGIN
  SELECT count(*) INTO v_fallos FROM pg_temp.resultados WHERE estado LIKE 'FALLO%';
  SELECT count(*) INTO v_total  FROM pg_temp.resultados;
  IF v_fallos > 0 THEN
    RAISE EXCEPTION '% de % pruebas fallaron', v_fallos, v_total;
  END IF;
  RAISE NOTICE 'TODAS LAS PRUEBAS PASARON (% casos)', v_total;
END $$;

ROLLBACK;
