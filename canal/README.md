# canal/

WhatsApp por la API de PulseChat, la única integración del repo:

- `firma.ts`: la firma HMAC-SHA256 de cada entrega (`X-PulseChat-Signature`), sobre el cuerpo crudo y en tiempo constante.
- `eventos.ts`: el sobre del webhook `v2` y el mensaje entrante (texto, toque de botón con su `id`, u otro tipo). Las
  muestras del panel («Probar») nunca se atienden.
- `duplicados.ts`: cada mensaje se atiende una sola vez, por `message_id`, registrado en la base (sobrevive a un reinicio).
- `pulsechat.ts`: los envíos de texto y botones por la misma línea por la que llegó el mensaje (sandbox o instancia), con
  clave de idempotencia; los errores traen el código de PulseChat, nunca el cuerpo (puede traer el teléfono).
- `servidor-webhook.ts`: `POST /webhook` contesta 200 apenas verifica la firma y después le pasa el evento al agente.

El teléfono de quien escribe lo fija el webhook; ningún texto lo cambia. Qué línea atiende el agente y qué hace con cada
mensaje está en [servidor/atender.ts](../servidor/atender.ts).

Las pruebas usan las entregas firmadas de los ejemplos oficiales (`fixtures/`, los mismos bytes y firmas). Contrato de
los eventos y ejemplos en otros lenguajes: https://github.com/hekanex/whatsapp-api-examples
