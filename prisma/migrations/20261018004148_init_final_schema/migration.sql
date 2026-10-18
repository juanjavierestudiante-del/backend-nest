-- CreateEnum
CREATE TYPE "ProveedorAuth" AS ENUM ('LOCAL', 'GOOGLE');

-- CreateEnum
CREATE TYPE "RolUsuario" AS ENUM ('ADMIN', 'EMPLEADO', 'CLIENTE');

-- CreateEnum
CREATE TYPE "EstadoGenerico" AS ENUM ('Activo', 'Inactivo');

-- CreateEnum
CREATE TYPE "EstadoProducto" AS ENUM ('Borrador', 'Activo', 'Inactivo', 'Descontinuado');

-- CreateEnum
CREATE TYPE "TipoAtributo" AS ENUM ('TEXTO', 'NUMERO', 'BOOLEANO');

-- CreateEnum
CREATE TYPE "TipoVisualizacionAtributo" AS ENUM ('text', 'color', 'image');

-- CreateEnum
CREATE TYPE "TipoMovimiento" AS ENUM ('IngresoInicial', 'Compra', 'Venta', 'ReversionCancelacion', 'Merma', 'Ajuste', 'Conteo');

-- CreateEnum
CREATE TYPE "EstadoPedido" AS ENUM ('PENDIENTE', 'CONFIRMADO', 'ENTREGADO', 'CANCELADO');

-- CreateEnum
CREATE TYPE "MetodoEntrega" AS ENUM ('PUNTO_ENTREGA', 'RECOJO_TIENDA', 'DELIVERY');

-- CreateEnum
CREATE TYPE "TipoPuntoEntrega" AS ENUM ('PUNTO_ENTREGA', 'RECOJO_TIENDA');

-- CreateTable
CREATE TABLE "usuario" (
    "id_usuario" SERIAL NOT NULL,
    "nombre" VARCHAR(150) NOT NULL,
    "apellido" VARCHAR(150),
    "email" VARCHAR(150) NOT NULL,
    "telefono" VARCHAR(20),
    "password" VARCHAR(255),
    "avatar_url" VARCHAR(500),
    "rol" "RolUsuario" NOT NULL DEFAULT 'CLIENTE',
    "estado" "EstadoGenerico" NOT NULL DEFAULT 'Activo',
    "email_verificado" BOOLEAN NOT NULL DEFAULT false,
    "telefono_verificado" BOOLEAN NOT NULL DEFAULT false,
    "fecha_registro" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "fecha_actualizacion" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "usuario_pkey" PRIMARY KEY ("id_usuario")
);

-- CreateTable
CREATE TABLE "auth_account" (
    "id_auth_account" SERIAL NOT NULL,
    "id_usuario" INTEGER NOT NULL,
    "provider" "ProveedorAuth" NOT NULL,
    "provider_user_id" VARCHAR(255) NOT NULL,
    "fecha_creacion" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "auth_account_pkey" PRIMARY KEY ("id_auth_account")
);

-- CreateTable
CREATE TABLE "categoria" (
    "id_categoria" SERIAL NOT NULL,
    "id_categoria_padre" INTEGER,
    "nombre" VARCHAR(100) NOT NULL,
    "slug" VARCHAR(150) NOT NULL,
    "descripcion" TEXT,
    "imagen_public_id" VARCHAR(255),
    "imagen_url" VARCHAR(500),
    "orden" INTEGER NOT NULL DEFAULT 0,
    "estado" "EstadoGenerico" NOT NULL DEFAULT 'Activo',

    CONSTRAINT "categoria_pkey" PRIMARY KEY ("id_categoria")
);

-- CreateTable
CREATE TABLE "marca" (
    "id_marca" SERIAL NOT NULL,
    "nombre" VARCHAR(100) NOT NULL,
    "estado" "EstadoGenerico" NOT NULL DEFAULT 'Activo',

    CONSTRAINT "marca_pkey" PRIMARY KEY ("id_marca")
);

-- CreateTable
CREATE TABLE "atributo" (
    "id_atributo" SERIAL NOT NULL,
    "nombre" VARCHAR(100) NOT NULL,
    "tipo" "TipoAtributo" NOT NULL DEFAULT 'TEXTO',
    "unidad" VARCHAR(20),
    "tipo_visualizacion" "TipoVisualizacionAtributo" NOT NULL DEFAULT 'text',
    "estado" "EstadoGenerico" NOT NULL DEFAULT 'Activo',

    CONSTRAINT "atributo_pkey" PRIMARY KEY ("id_atributo")
);

-- CreateTable
CREATE TABLE "valor_atributo" (
    "id_valor" SERIAL NOT NULL,
    "id_atributo" INTEGER NOT NULL,
    "valor" VARCHAR(100) NOT NULL,
    "visual_value" VARCHAR(255),
    "estado" "EstadoGenerico" NOT NULL DEFAULT 'Activo',

    CONSTRAINT "valor_atributo_pkey" PRIMARY KEY ("id_valor")
);

-- CreateTable
CREATE TABLE "producto" (
    "id_producto" SERIAL NOT NULL,
    "id_categoria" INTEGER NOT NULL,
    "id_atributo_principal" INTEGER,
    "id_lista_principal" INTEGER,
    "nombre" VARCHAR(150) NOT NULL,
    "slug" VARCHAR(180) NOT NULL,
    "descripcion_corta" VARCHAR(255),
    "descripcion" TEXT,
    "destacado" BOOLEAN NOT NULL DEFAULT false,
    "rating" DECIMAL(2,1),
    "meta_titulo" VARCHAR(160),
    "meta_descripcion" VARCHAR(255),
    "estado" "EstadoProducto" NOT NULL DEFAULT 'Borrador',
    "motivo_desactivacion" VARCHAR(255),
    "id_usuario_desactivo" INTEGER,
    "fecha_desactivacion" TIMESTAMP(3),
    "fecha_registro" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "fecha_actualizacion" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "fecha_publicacion" TIMESTAMP(3),

    CONSTRAINT "producto_pkey" PRIMARY KEY ("id_producto")
);

-- CreateTable
CREATE TABLE "producto_atributo" (
    "id_producto" INTEGER NOT NULL,
    "id_atributo" INTEGER NOT NULL,
    "valor_texto" VARCHAR(255),
    "valor_numero" DECIMAL(12,4),
    "valor_booleano" BOOLEAN,
    "orden" INTEGER NOT NULL DEFAULT 0,
    "estado" "EstadoGenerico" NOT NULL DEFAULT 'Activo',

    CONSTRAINT "producto_atributo_pkey" PRIMARY KEY ("id_producto","id_atributo")
);

-- CreateTable
CREATE TABLE "imagen_producto" (
    "id_imagen" SERIAL NOT NULL,
    "id_producto" INTEGER NOT NULL,
    "public_id" VARCHAR(255) NOT NULL,
    "url" VARCHAR(500) NOT NULL,
    "principal" BOOLEAN NOT NULL DEFAULT false,
    "orden_imagen" INTEGER NOT NULL DEFAULT 1,
    "estado" "EstadoGenerico" NOT NULL DEFAULT 'Activo',

    CONSTRAINT "imagen_producto_pkey" PRIMARY KEY ("id_imagen")
);

-- CreateTable
CREATE TABLE "imagen_variante" (
    "id_imagen" SERIAL NOT NULL,
    "id_variante" INTEGER NOT NULL,
    "public_id" VARCHAR(255) NOT NULL,
    "url" VARCHAR(500) NOT NULL,
    "principal" BOOLEAN NOT NULL DEFAULT false,
    "orden_imagen" INTEGER NOT NULL DEFAULT 1,
    "estado" "EstadoGenerico" NOT NULL DEFAULT 'Activo',

    CONSTRAINT "imagen_variante_pkey" PRIMARY KEY ("id_imagen")
);

-- CreateTable
CREATE TABLE "presentacion" (
    "id_presentacion" SERIAL NOT NULL,
    "id_producto" INTEGER NOT NULL,
    "nombre" VARCHAR(100) NOT NULL,
    "unidades_referencia" INTEGER NOT NULL,
    "salto" INTEGER NOT NULL,
    "minimo" INTEGER NOT NULL,
    "principal" BOOLEAN NOT NULL DEFAULT false,
    "orden" INTEGER NOT NULL DEFAULT 0,
    "estado" "EstadoGenerico" NOT NULL DEFAULT 'Activo',
    "fecha_creacion" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "fecha_actualizacion" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "presentacion_pkey" PRIMARY KEY ("id_presentacion")
);

-- CreateTable
CREATE TABLE "lista_precio" (
    "id_lista_precio" SERIAL NOT NULL,
    "id_producto" INTEGER NOT NULL,
    "nombre" VARCHAR(100) NOT NULL,
    "orden" INTEGER NOT NULL DEFAULT 0,
    "estado" "EstadoGenerico" NOT NULL DEFAULT 'Activo',
    "fecha_creacion" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "fecha_actualizacion" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lista_precio_pkey" PRIMARY KEY ("id_lista_precio")
);

-- CreateTable
CREATE TABLE "precio_presentacion" (
    "id_precio" SERIAL NOT NULL,
    "id_lista_precio" INTEGER NOT NULL,
    "id_presentacion" INTEGER NOT NULL,
    "precio_unitario" DECIMAL(12,4) NOT NULL,
    "estado" "EstadoGenerico" NOT NULL DEFAULT 'Activo',

    CONSTRAINT "precio_presentacion_pkey" PRIMARY KEY ("id_precio")
);

-- CreateTable
CREATE TABLE "producto_variante" (
    "id_variante" SERIAL NOT NULL,
    "id_producto" INTEGER NOT NULL,
    "id_valor" INTEGER,
    "id_lista_precio" INTEGER NOT NULL,
    "id_marca" INTEGER,
    "sku" VARCHAR(50) NOT NULL DEFAULT '',
    "codigo_barras" VARCHAR(100),
    "peso" DECIMAL(10,2),
    "estado" "EstadoGenerico" NOT NULL DEFAULT 'Activo',

    CONSTRAINT "producto_variante_pkey" PRIMARY KEY ("id_variante")
);

-- CreateTable
CREATE TABLE "inventario" (
    "id_inventario" SERIAL NOT NULL,
    "id_variante" INTEGER NOT NULL,
    "stock_actual" INTEGER NOT NULL DEFAULT 0,
    "stock_minimo" INTEGER NOT NULL DEFAULT 0,
    "stock_maximo" INTEGER,

    CONSTRAINT "inventario_pkey" PRIMARY KEY ("id_inventario")
);

-- CreateTable
CREATE TABLE "movimiento_inventario" (
    "id_movimiento" SERIAL NOT NULL,
    "id_variante" INTEGER NOT NULL,
    "id_pedido_detalle" INTEGER,
    "id_usuario" INTEGER NOT NULL,
    "tipo" "TipoMovimiento" NOT NULL,
    "cantidad" INTEGER NOT NULL,
    "stock_anterior" INTEGER NOT NULL,
    "stock_nuevo" INTEGER NOT NULL,
    "motivo" VARCHAR(255),
    "fecha" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "movimiento_inventario_pkey" PRIMARY KEY ("id_movimiento")
);

-- CreateTable
CREATE TABLE "carrito" (
    "id_carrito" SERIAL NOT NULL,
    "id_usuario" INTEGER NOT NULL,
    "fecha_creacion" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "carrito_pkey" PRIMARY KEY ("id_carrito")
);

-- CreateTable
CREATE TABLE "carrito_detalle" (
    "id_detalle" SERIAL NOT NULL,
    "id_carrito" INTEGER NOT NULL,
    "id_variante" INTEGER NOT NULL,
    "id_presentacion" INTEGER NOT NULL,
    "cantidad" INTEGER NOT NULL,

    CONSTRAINT "carrito_detalle_pkey" PRIMARY KEY ("id_detalle")
);

-- CreateTable
CREATE TABLE "punto_entrega" (
    "id_punto_entrega" SERIAL NOT NULL,
    "nombre" VARCHAR(150) NOT NULL,
    "descripcion" TEXT,
    "referencia" VARCHAR(255),
    "estado" "EstadoGenerico" NOT NULL DEFAULT 'Activo',
    "orden" INTEGER NOT NULL DEFAULT 0,
    "tipo" "TipoPuntoEntrega" NOT NULL,
    "fecha_creacion" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "fecha_actualizacion" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "punto_entrega_pkey" PRIMARY KEY ("id_punto_entrega")
);

-- CreateTable
CREATE TABLE "configuracion_entrega" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "delivery_habilitado" BOOLEAN NOT NULL DEFAULT true,
    "monto_minimo_delivery" DECIMAL(10,2) NOT NULL DEFAULT 150,
    "mensaje_delivery" VARCHAR(255),
    "fecha_actualizacion" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "configuracion_entrega_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pedido" (
    "id_pedido" SERIAL NOT NULL,
    "id_usuario" INTEGER NOT NULL,
    "estado" "EstadoPedido" NOT NULL DEFAULT 'PENDIENTE',
    "total" DECIMAL(10,2) NOT NULL,
    "nombre_contacto" VARCHAR(150) NOT NULL,
    "telefono_contacto" VARCHAR(50) NOT NULL,
    "direccion_entrega" VARCHAR(255),
    "metodo_entrega" "MetodoEntrega",
    "id_punto_entrega" INTEGER,
    "punto_entrega_nombre" VARCHAR(150),
    "punto_entrega_referencia" VARCHAR(255),
    "delivery_zona" VARCHAR(150),
    "delivery_direccion" VARCHAR(255),
    "delivery_referencia" VARCHAR(255),
    "notas" TEXT,
    "id_usuario_confirmo" INTEGER,
    "fecha_confirmacion" TIMESTAMP(3),
    "fecha_entrega" TIMESTAMP(3),
    "fecha_cancelacion" TIMESTAMP(3),
    "motivo_cancelacion" VARCHAR(255),
    "fecha_creacion" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "fecha_actualizacion" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pedido_pkey" PRIMARY KEY ("id_pedido")
);

-- CreateTable
CREATE TABLE "pedido_detalle" (
    "id_detalle" SERIAL NOT NULL,
    "id_pedido" INTEGER NOT NULL,
    "id_variante" INTEGER NOT NULL,
    "id_presentacion" INTEGER NOT NULL,
    "id_lista_precio" INTEGER NOT NULL,
    "cantidad" INTEGER NOT NULL,
    "precio_unitario" DECIMAL(12,4) NOT NULL,
    "total_linea" DECIMAL(10,2) NOT NULL,
    "salto_usado" INTEGER NOT NULL,
    "minimo_usado" INTEGER NOT NULL,
    "presentacion_nombre" VARCHAR(100) NOT NULL,
    "lista_precio_nombre" VARCHAR(100) NOT NULL,
    "nombre_producto_snapshot" VARCHAR(150) NOT NULL,
    "sku_snapshot" VARCHAR(50) NOT NULL,
    "nombre_atributo_principal_snapshot" VARCHAR(100),
    "valor_atributo_principal_snapshot" VARCHAR(100),

    CONSTRAINT "pedido_detalle_pkey" PRIMARY KEY ("id_detalle")
);

-- CreateTable
CREATE TABLE "refresh_token" (
    "id" SERIAL NOT NULL,
    "id_usuario" INTEGER NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "revoked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "refresh_token_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "usuario_email_key" ON "usuario"("email");

-- CreateIndex
CREATE UNIQUE INDEX "usuario_telefono_key" ON "usuario"("telefono");

-- CreateIndex
CREATE INDEX "auth_account_id_usuario_idx" ON "auth_account"("id_usuario");

-- CreateIndex
CREATE UNIQUE INDEX "auth_account_provider_provider_user_id_key" ON "auth_account"("provider", "provider_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "categoria_slug_key" ON "categoria"("slug");

-- CreateIndex
CREATE INDEX "categoria_id_categoria_padre_idx" ON "categoria"("id_categoria_padre");

-- CreateIndex
CREATE UNIQUE INDEX "marca_nombre_key" ON "marca"("nombre");

-- CreateIndex
CREATE UNIQUE INDEX "atributo_nombre_key" ON "atributo"("nombre");

-- CreateIndex
CREATE UNIQUE INDEX "valor_atributo_id_atributo_valor_key" ON "valor_atributo"("id_atributo", "valor");

-- CreateIndex
CREATE UNIQUE INDEX "producto_id_lista_principal_key" ON "producto"("id_lista_principal");

-- CreateIndex
CREATE UNIQUE INDEX "producto_slug_key" ON "producto"("slug");

-- CreateIndex
CREATE INDEX "producto_id_categoria_idx" ON "producto"("id_categoria");

-- CreateIndex
CREATE INDEX "producto_id_atributo_principal_idx" ON "producto"("id_atributo_principal");

-- CreateIndex
CREATE INDEX "producto_atributo_id_atributo_idx" ON "producto_atributo"("id_atributo");

-- CreateIndex
CREATE INDEX "imagen_producto_id_producto_idx" ON "imagen_producto"("id_producto");

-- CreateIndex
CREATE INDEX "imagen_variante_id_variante_idx" ON "imagen_variante"("id_variante");

-- CreateIndex
CREATE INDEX "presentacion_id_producto_estado_orden_idx" ON "presentacion"("id_producto", "estado", "orden");

-- CreateIndex
CREATE UNIQUE INDEX "presentacion_id_producto_nombre_key" ON "presentacion"("id_producto", "nombre");

-- CreateIndex
CREATE INDEX "lista_precio_id_producto_estado_orden_idx" ON "lista_precio"("id_producto", "estado", "orden");

-- CreateIndex
CREATE UNIQUE INDEX "lista_precio_id_producto_nombre_key" ON "lista_precio"("id_producto", "nombre");

-- CreateIndex
CREATE INDEX "precio_presentacion_id_presentacion_idx" ON "precio_presentacion"("id_presentacion");

-- CreateIndex
CREATE UNIQUE INDEX "precio_presentacion_id_lista_precio_id_presentacion_key" ON "precio_presentacion"("id_lista_precio", "id_presentacion");

-- CreateIndex
CREATE UNIQUE INDEX "producto_variante_sku_key" ON "producto_variante"("sku");

-- CreateIndex
CREATE UNIQUE INDEX "producto_variante_codigo_barras_key" ON "producto_variante"("codigo_barras");

-- CreateIndex
CREATE INDEX "producto_variante_id_producto_idx" ON "producto_variante"("id_producto");

-- CreateIndex
CREATE INDEX "producto_variante_id_lista_precio_idx" ON "producto_variante"("id_lista_precio");

-- CreateIndex
CREATE UNIQUE INDEX "producto_variante_id_producto_id_valor_key" ON "producto_variante"("id_producto", "id_valor");

-- CreateIndex
CREATE UNIQUE INDEX "inventario_id_variante_key" ON "inventario"("id_variante");

-- CreateIndex
CREATE INDEX "movimiento_inventario_id_variante_fecha_idx" ON "movimiento_inventario"("id_variante", "fecha");

-- CreateIndex
CREATE INDEX "movimiento_inventario_id_pedido_detalle_idx" ON "movimiento_inventario"("id_pedido_detalle");

-- CreateIndex
CREATE UNIQUE INDEX "carrito_id_usuario_key" ON "carrito"("id_usuario");

-- CreateIndex
CREATE INDEX "carrito_detalle_id_variante_idx" ON "carrito_detalle"("id_variante");

-- CreateIndex
CREATE INDEX "carrito_detalle_id_presentacion_idx" ON "carrito_detalle"("id_presentacion");

-- CreateIndex
CREATE UNIQUE INDEX "carrito_detalle_id_carrito_id_variante_id_presentacion_key" ON "carrito_detalle"("id_carrito", "id_variante", "id_presentacion");

-- CreateIndex
CREATE UNIQUE INDEX "punto_entrega_nombre_key" ON "punto_entrega"("nombre");

-- CreateIndex
CREATE INDEX "punto_entrega_estado_tipo_orden_idx" ON "punto_entrega"("estado", "tipo", "orden");

-- CreateIndex
CREATE INDEX "pedido_id_usuario_fecha_creacion_idx" ON "pedido"("id_usuario", "fecha_creacion");

-- CreateIndex
CREATE INDEX "pedido_id_punto_entrega_idx" ON "pedido"("id_punto_entrega");

-- CreateIndex
CREATE INDEX "pedido_estado_idx" ON "pedido"("estado");

-- CreateIndex
CREATE INDEX "pedido_detalle_id_pedido_idx" ON "pedido_detalle"("id_pedido");

-- CreateIndex
CREATE INDEX "pedido_detalle_id_variante_idx" ON "pedido_detalle"("id_variante");

-- CreateIndex
CREATE INDEX "pedido_detalle_id_presentacion_idx" ON "pedido_detalle"("id_presentacion");

-- CreateIndex
CREATE UNIQUE INDEX "refresh_token_token_hash_key" ON "refresh_token"("token_hash");

-- CreateIndex
CREATE INDEX "refresh_token_id_usuario_idx" ON "refresh_token"("id_usuario");

-- AddForeignKey
ALTER TABLE "auth_account" ADD CONSTRAINT "auth_account_id_usuario_fkey" FOREIGN KEY ("id_usuario") REFERENCES "usuario"("id_usuario") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "categoria" ADD CONSTRAINT "categoria_id_categoria_padre_fkey" FOREIGN KEY ("id_categoria_padre") REFERENCES "categoria"("id_categoria") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "valor_atributo" ADD CONSTRAINT "valor_atributo_id_atributo_fkey" FOREIGN KEY ("id_atributo") REFERENCES "atributo"("id_atributo") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "producto" ADD CONSTRAINT "producto_id_categoria_fkey" FOREIGN KEY ("id_categoria") REFERENCES "categoria"("id_categoria") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "producto" ADD CONSTRAINT "producto_id_atributo_principal_fkey" FOREIGN KEY ("id_atributo_principal") REFERENCES "atributo"("id_atributo") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "producto" ADD CONSTRAINT "producto_id_lista_principal_fkey" FOREIGN KEY ("id_lista_principal") REFERENCES "lista_precio"("id_lista_precio") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "producto" ADD CONSTRAINT "producto_id_usuario_desactivo_fkey" FOREIGN KEY ("id_usuario_desactivo") REFERENCES "usuario"("id_usuario") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "producto_atributo" ADD CONSTRAINT "producto_atributo_id_producto_fkey" FOREIGN KEY ("id_producto") REFERENCES "producto"("id_producto") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "producto_atributo" ADD CONSTRAINT "producto_atributo_id_atributo_fkey" FOREIGN KEY ("id_atributo") REFERENCES "atributo"("id_atributo") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imagen_producto" ADD CONSTRAINT "imagen_producto_id_producto_fkey" FOREIGN KEY ("id_producto") REFERENCES "producto"("id_producto") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imagen_variante" ADD CONSTRAINT "imagen_variante_id_variante_fkey" FOREIGN KEY ("id_variante") REFERENCES "producto_variante"("id_variante") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "presentacion" ADD CONSTRAINT "presentacion_id_producto_fkey" FOREIGN KEY ("id_producto") REFERENCES "producto"("id_producto") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lista_precio" ADD CONSTRAINT "lista_precio_id_producto_fkey" FOREIGN KEY ("id_producto") REFERENCES "producto"("id_producto") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "precio_presentacion" ADD CONSTRAINT "precio_presentacion_id_lista_precio_fkey" FOREIGN KEY ("id_lista_precio") REFERENCES "lista_precio"("id_lista_precio") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "precio_presentacion" ADD CONSTRAINT "precio_presentacion_id_presentacion_fkey" FOREIGN KEY ("id_presentacion") REFERENCES "presentacion"("id_presentacion") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "producto_variante" ADD CONSTRAINT "producto_variante_id_producto_fkey" FOREIGN KEY ("id_producto") REFERENCES "producto"("id_producto") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "producto_variante" ADD CONSTRAINT "producto_variante_id_valor_fkey" FOREIGN KEY ("id_valor") REFERENCES "valor_atributo"("id_valor") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "producto_variante" ADD CONSTRAINT "producto_variante_id_lista_precio_fkey" FOREIGN KEY ("id_lista_precio") REFERENCES "lista_precio"("id_lista_precio") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "producto_variante" ADD CONSTRAINT "producto_variante_id_marca_fkey" FOREIGN KEY ("id_marca") REFERENCES "marca"("id_marca") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventario" ADD CONSTRAINT "inventario_id_variante_fkey" FOREIGN KEY ("id_variante") REFERENCES "producto_variante"("id_variante") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "movimiento_inventario" ADD CONSTRAINT "movimiento_inventario_id_variante_fkey" FOREIGN KEY ("id_variante") REFERENCES "producto_variante"("id_variante") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "movimiento_inventario" ADD CONSTRAINT "movimiento_inventario_id_usuario_fkey" FOREIGN KEY ("id_usuario") REFERENCES "usuario"("id_usuario") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "movimiento_inventario" ADD CONSTRAINT "movimiento_inventario_id_pedido_detalle_fkey" FOREIGN KEY ("id_pedido_detalle") REFERENCES "pedido_detalle"("id_detalle") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "carrito" ADD CONSTRAINT "carrito_id_usuario_fkey" FOREIGN KEY ("id_usuario") REFERENCES "usuario"("id_usuario") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "carrito_detalle" ADD CONSTRAINT "carrito_detalle_id_carrito_fkey" FOREIGN KEY ("id_carrito") REFERENCES "carrito"("id_carrito") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "carrito_detalle" ADD CONSTRAINT "carrito_detalle_id_variante_fkey" FOREIGN KEY ("id_variante") REFERENCES "producto_variante"("id_variante") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "carrito_detalle" ADD CONSTRAINT "carrito_detalle_id_presentacion_fkey" FOREIGN KEY ("id_presentacion") REFERENCES "presentacion"("id_presentacion") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pedido" ADD CONSTRAINT "pedido_id_usuario_fkey" FOREIGN KEY ("id_usuario") REFERENCES "usuario"("id_usuario") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pedido" ADD CONSTRAINT "pedido_id_usuario_confirmo_fkey" FOREIGN KEY ("id_usuario_confirmo") REFERENCES "usuario"("id_usuario") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pedido" ADD CONSTRAINT "pedido_id_punto_entrega_fkey" FOREIGN KEY ("id_punto_entrega") REFERENCES "punto_entrega"("id_punto_entrega") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pedido_detalle" ADD CONSTRAINT "pedido_detalle_id_pedido_fkey" FOREIGN KEY ("id_pedido") REFERENCES "pedido"("id_pedido") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pedido_detalle" ADD CONSTRAINT "pedido_detalle_id_variante_fkey" FOREIGN KEY ("id_variante") REFERENCES "producto_variante"("id_variante") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pedido_detalle" ADD CONSTRAINT "pedido_detalle_id_presentacion_fkey" FOREIGN KEY ("id_presentacion") REFERENCES "presentacion"("id_presentacion") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pedido_detalle" ADD CONSTRAINT "pedido_detalle_id_lista_precio_fkey" FOREIGN KEY ("id_lista_precio") REFERENCES "lista_precio"("id_lista_precio") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refresh_token" ADD CONSTRAINT "refresh_token_id_usuario_fkey" FOREIGN KEY ("id_usuario") REFERENCES "usuario"("id_usuario") ON DELETE RESTRICT ON UPDATE CASCADE;
