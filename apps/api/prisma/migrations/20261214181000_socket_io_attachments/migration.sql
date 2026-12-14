-- Relay table for large Socket.IO payloads between API instances (REALTIME_ADAPTER=postgres).
-- Layout required by @socket.io/postgres-adapter, which inserts and deletes the rows itself.
-- CreateTable
CREATE TABLE "socket_io_attachments" (
    "id" BIGSERIAL NOT NULL,
    "created_at" TIMESTAMPTZ(6) DEFAULT CURRENT_TIMESTAMP,
    "payload" BYTEA
);

-- CreateIndex
CREATE UNIQUE INDEX "socket_io_attachments_id_key" ON "socket_io_attachments"("id");

