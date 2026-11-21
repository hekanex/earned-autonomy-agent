# earned-autonomy-agent

Un agente de IA de referencia en el que **cada función gana su autonomía con evidencia y la pierde con errores**: empieza
en *sugerir*, pasa a *confirmar* o a *ejecutar solo* cuando los números lo justifican, y baja sola cuando se equivoca.
Es el código de la charla «De "Sugerir" a "Ejecutar Solo": Arquitectura y Gobernanza de Agentes Autónomos con Gemini en
Producción» (DevFest Santa Cruz 2026), con [Google ADK](https://adk.dev) para TypeScript y Gemini.

> **En construcción** para el 28 de noviembre de 2026. Hoy el agente ya contesta por WhatsApp sobre los focos de calor:
> el canal de PulseChat (webhook firmado, sin respuestas duplicadas), la carga diaria de INPE con la consulta directa que
> hace de juez y el filtro de herramientas por turno con ADK. Falta la escalera en sí (que cada respuesta pase o no por el
> juez según el nivel de su función), los botones para confirmar y la consola.

## Por qué

Los frameworks resuelven el bucle del agente y una aprobación **fija** por herramienta. Ninguno trae la **transición**:
cuándo y por qué una función pasa de sugerir a ejecutar sola, y qué la hace volver. Eso es lo que aporta este repo:

1. una escalera por clase de riesgo, con piso de Wilson, mínimo de casos y de días;
2. la bajada automática por correcciones;
3. un modo sugerencia que mide la decisión del agente contra un juez antes de soltarla;
4. un verificador de salida con recibos de ejecución;
5. escenarios adversariales que corren en CI.

## La demo

Datos reales y abiertos: los **focos de calor de INPE** (Programa Queimadas) para Bolivia. Toda consulta tiene una sola
respuesta correcta en la base, así que el juez que sube o baja la autonomía no depende de opiniones.
**Demostración: no es una alerta oficial.** Las personas hablan con el agente por WhatsApp; el canal es la
[API de WhatsApp de PulseChat](https://github.com/hekanex/whatsapp-api-examples) (webhook firmado y envíos).

## La escalera

| Clase | Escalones | Para subir |
|---|---|---|
| lectura | sugerir → ejecutar solo | piso de Wilson ≥ 0,85 con ≥ 50 casos |
| escritura reversible | sugerir → confirmar → ejecutar solo | ≥ 0,90 con ≥ 100 y cero escrituras mal; a ejecutar solo ≥ 0,95 con ≥ 200 |
| escritura pública | sugerir → ejecutar solo | ≥ 0,95 con ≥ 200, cero escrituras mal y aprobación del dueño |
| irreversible | sugerir → confirmar (tope) | ≥ 0,95 con ≥ 200 y cero escrituras mal |
| plata y fiscal | sugerir (tope) | nunca |

Siempre 14 días de datos como mínimo (en la demo el reloj corre con 0 días, rotulado en pantalla). Baja sola con más de
5 % de correcciones en los últimos 50 casos (lectura) o más de 2 % (escrituras).

## Arquitectura

Un solo repo, con una frontera que el código hace cumplir: **`agente/` nunca importa `dominio/`**; ve el negocio solo
por el contrato de `herramientas/` (`npm run check:frontera`).

```
dominio/       negocio sin IA: focos, cargas, suscripciones, difusiones, ingesta de INPE
herramientas/  contrato: cada función con su clase de riesgo y su nivel inicial
agente/        harness, escalera, sombra, verificador y guardia de inyección (ADK + Gemini)
canal/         WhatsApp por la API de PulseChat: webhook con firma HMAC y envíos
consola/       la consola del operador
compuerta/     escenarios adversariales para CI
base/          la conexión a Postgres; cada carpeta trae su esquema.sql
servidor/      el arranque: conecta todo y atiende cada mensaje de su línea, una sola vez
```

**Antes de cada llamada al modelo**, el harness decide qué herramientas puede usar en ese turno y quita las demás con
su motivo (`pausa`, `autonomia`, `identidad`, `inyeccion`, `canal`): [agente/permisos.ts](agente/permisos.ts). ADK
resuelve las herramientas de un toolset en cada llamada, así que el filtro va en un toolset que lee ese permiso del
estado de la sesión: [agente/herramientas-por-turno.ts](agente/herramientas-por-turno.ts). Si el modelo igual pide una
herramienta que no se le ofreció, ADK no la ejecuta y le contesta que no existe (está en las pruebas).

## Probar

```bash
npm install
npm run check                          # tipos, frontera y pruebas (sin red: el modelo de las pruebas es falso)
GOOGLE_API_KEY=... npm run t01:gemini  # el mismo filtro con Gemini real
docker compose up -d                   # Postgres (solo en esta máquina)
npm run ingesta                        # baja de INPE los últimos 3 días y muestra un resumen
```

Con la base levantada, `DATABASE_URL=postgres://agente:agente-local@localhost:5432/agente npm test` también corre las
pruebas de la base. Node 22 o más. Las variables están en [.env.example](.env.example).

### Por WhatsApp (sandbox de PulseChat)

El agente corre en tu máquina y habla por WhatsApp a través de la API de PulseChat. Para desarrollar alcanza el
**sandbox**: un número compartido al que te unís desde tu teléfono, sin línea propia.

1. `ngrok http 3000` para que PulseChat llegue a tu máquina (con el dominio fijo gratis de ngrok, la URL no cambia).
2. En el panel de developers de PulseChat: una clave **de test** (`nx_test_…`) y un webhook `v2` de **todas las
   líneas** con `message.received`, apuntando a `https://<tu-url-de-ngrok>/webhook`. Guardá el secreto: se ve una
   sola vez. Al crear la clave, el selector «Modo» viene en Live: elegí **Test**. La URL de ngrok copiala de
   `http://127.0.0.1:4040`, no de la terminal (ahí puede verse cortada). Usá una cuenta sin líneas reales: ese webhook recibe también lo que entra por las líneas reales de la
   cuenta. El agente igual atiende solo la suya (el sandbox, o `PULSECHAT_INSTANCE_ID`) y no procesa el resto.
3. `cp .env.example .env` y completá `GOOGLE_API_KEY`, `PULSECHAT_API_KEY` y `PULSECHAT_WEBHOOK_SECRET`.
4. `docker compose up -d` y `npm start`: carga INPE, levanta el webhook en `:3000` y te dice el código para unirte.
5. Desde tu WhatsApp, mandá `join <código>` al número del sandbox y preguntá, por ejemplo, «¿cuántos focos hubo ayer en
   Chiquitos?». La sesión dura 72 horas, con hasta 50 respuestas por día.

Para una línea real: `PULSECHAT_API_KEY=nx_live_…` y `PULSECHAT_INSTANCE_ID=<id de la instancia>`. El código no cambia.

## Licencia

MIT © Hekanex. Clonalo, cambiá el dominio por el tuyo y quedate con la gobernanza.
