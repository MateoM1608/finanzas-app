-- CreateTable
CREATE TABLE "conexiones_mcp" (
    "id" TEXT NOT NULL,
    "usuario_id" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "puede_registrar" BOOLEAN NOT NULL DEFAULT false,
    "token_hash" TEXT NOT NULL,
    "prefijo" TEXT NOT NULL,
    "sesion_version" INTEGER NOT NULL,
    "ultimo_uso" TIMESTAMP(3),
    "creado_en" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "conexiones_mcp_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "conexiones_mcp_token_hash_key" ON "conexiones_mcp"("token_hash");

-- CreateIndex
CREATE INDEX "conexiones_mcp_usuario_id_idx" ON "conexiones_mcp"("usuario_id");

-- AddForeignKey
ALTER TABLE "conexiones_mcp" ADD CONSTRAINT "conexiones_mcp_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE CASCADE ON UPDATE CASCADE;
