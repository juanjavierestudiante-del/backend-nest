-- CreateEnum
CREATE TYPE "EventoAcceso" AS ENUM ('INGRESO', 'SALIDA', 'INTENTO_FALLIDO', 'BLOQUEO');

-- AlterTable
ALTER TABLE "usuario"
    ADD COLUMN "intentos_fallidos" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "bloqueado_hasta" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "registro_acceso" (
    "id_registro" SERIAL NOT NULL,
    "id_usuario" INTEGER,
    "email" VARCHAR(150),
    "evento" "EventoAcceso" NOT NULL,
    "ip" VARCHAR(64),
    "navegador" VARCHAR(120),
    "user_agent" TEXT,
    "fecha" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "registro_acceso_pkey" PRIMARY KEY ("id_registro")
);

-- CreateTable
CREATE TABLE "password_reset_token" (
    "id_token" SERIAL NOT NULL,
    "id_usuario" INTEGER NOT NULL,
    "token_hash" VARCHAR(64) NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "used_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "password_reset_token_pkey" PRIMARY KEY ("id_token")
);

-- CreateIndex
CREATE INDEX "registro_acceso_fecha_idx" ON "registro_acceso"("fecha");

-- CreateIndex
CREATE INDEX "registro_acceso_id_usuario_fecha_idx" ON "registro_acceso"("id_usuario", "fecha");

-- CreateIndex
CREATE INDEX "password_reset_token_id_usuario_idx" ON "password_reset_token"("id_usuario");

-- CreateIndex
CREATE INDEX "password_reset_token_expires_at_idx" ON "password_reset_token"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "password_reset_token_token_hash_key" ON "password_reset_token"("token_hash");

-- AddForeignKey
ALTER TABLE "registro_acceso" ADD CONSTRAINT "registro_acceso_id_usuario_fkey" FOREIGN KEY ("id_usuario") REFERENCES "usuario"("id_usuario") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "password_reset_token" ADD CONSTRAINT "password_reset_token_id_usuario_fkey" FOREIGN KEY ("id_usuario") REFERENCES "usuario"("id_usuario") ON DELETE CASCADE ON UPDATE CASCADE;
