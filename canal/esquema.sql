-- Idempotencia del webhook (canal/): un mensaje de WhatsApp se atiende una sola vez aunque llegue repetido.
CREATE TABLE IF NOT EXISTS mensajes_procesados (
  mensaje_id  text PRIMARY KEY,                      -- message_id de WhatsApp
  recibido_en timestamptz NOT NULL DEFAULT now()
);
