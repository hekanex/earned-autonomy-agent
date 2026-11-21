# consola/

La consola del operador, sin frameworks (`index.html`, `app.js`, `estilos.css`). La sirve `servidor/consola.ts`, con
usuario y clave (`OPERADOR_USUARIO`, `OPERADOR_CLAVE`), y se actualiza en vivo por SSE.

1. **Escalera:** una tarjeta por función. Muestra el nivel, la clase de riesgo, los casos y el piso de Wilson contra el
   umbral, y las correcciones de los últimos 50 contra el tope. Debajo dice qué le falta para subir. El reloj de la demo
   aparece rotulado. Al lado van el QR para unirse y el contador de conversaciones. La tarjeta se anima al subir o bajar.
2. **Bandeja:** los pedidos en *sugerir* y las alertas para difundir. Cada uno se aprueba, se edita (las alertas) o se
   rechaza, y cada decisión suma evidencia.
3. **Traza:** de cada mensaje muestra las herramientas que vio el modelo y las que se quitaron con su motivo. También lo
   que hizo, el nivel de cada función, el verificador, el veredicto del juez, el plan congelado, el recibo y la
   respuesta enviada.

El interruptor de pánico pone todo en *sugerir* o apaga el agente; apagado contesta un mensaje fijo, sin el modelo.
Con `?proyector=1` se ve solo lo que va a la pantalla grande, sin controles. La consola nunca muestra teléfonos.
