# Catálogo público

## Detalle del producto

- `GET /productos/:slug` usa `CROSS JOIN` entre `lista_precio` y `presentacion`
  (con `LEFT JOIN` a `precio_presentacion`) para conservar cada par
  lista × presentación y poder responder `disponible: false` cuando falta el
  precio, en lugar de omitir la fila.

## Pendientes

- **Búsqueda sin tildes**: usar `unaccent` o una columna normalizada para que
  una búsqueda sin tilde encuentre nombres con tilde.
- **`GET /admin/marcas/opciones`**: listado sin paginar (`idMarca`, `nombre`,
  solo activas) para selectores del frontend.
- **Caché del catálogo público**: evaluar Redis/Upstash después de medir el
  rendimiento real en Render.
