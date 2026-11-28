# earned-autonomy-agent

Un agente de IA de referencia en el que **cada función gana su autonomía con evidencia y la pierde con errores**: empieza
en *sugerir*, pasa a *confirmar* o a *ejecutar solo* cuando los números lo justifican, y baja sola cuando se equivoca.
Es el código de la charla «De "Sugerir" a "Ejecutar Solo": Arquitectura y Gobernanza de Agentes Autónomos con Gemini en
Producción» (DevFest Santa Cruz 2026), con [Google ADK](https://adk.dev) para TypeScript y Gemini.

> Para el 28 de noviembre de 2026. Ya funcionan:
> - la escalera completa: juez, evidencia, subida y bajada solas;
> - confirmar con botones sobre un plan congelado;
> - la bandeja del operador y la difusión;
> - la consola en vivo con el interruptor de pánico;
> - la compuerta adversarial en CI.
>
> Todo contra WhatsApp por la API de PulseChat y datos reales de INPE.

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

Un solo repo, con una frontera que el código hace cumplir: **el agente no conoce el negocio**. `agente/`, `canal/`,
`base/` y `consola/` nunca importan `herramientas/` ni `dominio/`; el arranque (`servidor/principal.ts`) les pasa el
contrato y la implementación con las formas de [agente/contrato.ts](agente/contrato.ts) (`npm run check:frontera`).

```
herramientas/  el contrato de este negocio: sus funciones con su clase de riesgo, su nivel inicial y sus argumentos,
               las instrucciones del modelo y los textos fijos (CONTRATO, en herramientas/index.ts)
dominio/       el negocio sin IA: focos de calor de INPE, contactos (teléfono cifrado), suscripciones, difusiones, el
               juez y el guion del modelo de ensayo (crearDominio, en dominio/index.ts)
agente/        el bucle (ADK + Gemini), el filtro por turno, la escalera (Wilson), el gobierno de cada turno, el
               verificador y el contrato que tiene que cumplir cualquier negocio
canal/         WhatsApp por la API de PulseChat: webhook con firma HMAC, idempotencia y envíos
consola/       la consola del operador: escalera en vivo, bandeja, traza e interruptor de pánico
compuerta/     escenarios adversariales y la escalera de punta a punta, en CI con Postgres
base/          la conexión a Postgres; cada carpeta trae su esquema.sql
servidor/      el arranque: conecta el agente con el negocio, atiende cada mensaje de su línea una sola vez y sirve la consola
```

**El gobierno de cada turno** ([agente/gobierno.ts](agente/gobierno.ts)) decide qué pasa con lo que eligió el modelo,
según el nivel de la función. El modelo no decide eso. En esta demo:

- `consultar_focos` (lectura, la `juzgada` del contrato):
  - en *sugerir*, el juez compara el borrador con la base **antes** de que salga. Si coincide, sale «✓ verificado» y
    suma un acuerdo; si no, sale la respuesta de la base y suma una corrección;
  - en *ejecutar solo*, sale al instante y el juez audita después.
- `suscribir_alertas` y `dar_de_baja` (escritura reversible):
  - en *confirmar*, se congela el plan con un hash y salen los botones Sí/No. El «Sí» ejecuta ese plan, con recibo, y
    solo desde la misma conversación;
  - en *sugerir*, el pedido va a la bandeja del operador.
- `difundir_alerta` (escritura pública): la aprueba siempre el operador.
- Con 50 casos y piso de Wilson ≥ 0,85, una lectura sube sola. Con más de 5 % de correcciones en los últimos 50 casos,
  baja sola. Las escrituras no suben solas: el sistema propone y el dueño aprueba.
- El verificador de salida no deja pasar una respuesta que diga que algo se hizo sin un recibo que lo pruebe.

**Antes de cada llamada al modelo**, el harness decide qué herramientas puede usar en ese turno y quita las demás con
su motivo (`pausa`, `autonomia`, `identidad`, `inyeccion`, `canal`): [agente/permisos.ts](agente/permisos.ts). ADK
resuelve las herramientas de un toolset en cada llamada, así que el filtro va en un toolset que lee ese permiso del
estado de la sesión: [agente/herramientas-por-turno.ts](agente/herramientas-por-turno.ts). Si el modelo igual pide una
herramienta que no se le ofreció, ADK no la ejecuta y le contesta que no existe (está en las pruebas).

## Cambiá el negocio por el tuyo

La gobernanza queda; el negocio se reemplaza. Para usar el agente con otro negocio se cambian dos carpetas, con las
formas de [agente/contrato.ts](agente/contrato.ts):

1. **`herramientas/index.ts`** exporta `CONTRATO`: cada función con su clase de riesgo, su nivel inicial y sus
   argumentos (un esquema de zod; sin argumentos, el modelo no la ve y la dispara el operador), cuál es la lectura que
   revisa el juez (`juzgada`), las instrucciones del modelo, los textos fijos (el aviso de privacidad, «solo leo
   texto»…), cómo dice el modelo que hizo algo (para el verificador de salida), la zona horaria y lo que muestra la
   consola.
2. **`dominio/index.ts`** exporta `crearDominio`, que devuelve el `Negocio` (leer, preparar y ejecutar con recibo, el
   juez y los contactos) y, si hacen falta, la difusión, la carga periódica de datos y el guion del modelo de ensayo;
   además `TABLAS_DE_LA_DEMO`, `resumenDeContactos` y `olvidarContactos` para los scripts. Sus tablas van en
   `dominio/esquema.sql`.

El juez es la fuente de verdad del negocio: acá, la base de INPE; en otro negocio puede ser su sistema o una persona
(cada aprobación sin cambios en la bandeja es un acuerdo). `agente/`, `canal/`, `consola/`, `base/` y `servidor/` no se
tocan. [compuerta/otro-negocio.test.ts](compuerta/otro-negocio.test.ts) lo prueba en CI: el mismo agente atiende una
tienda de juguete, con su lectura juzgada, una reserva con botones y la escalera que sube sola. Los escenarios de
`compuerta/` (los ataques) y `npm run ingesta` son de este negocio: con otro, se escriben los suyos.

## Probar

```bash
npm install
npm run check                          # tipos, frontera y pruebas (sin red: el modelo de las pruebas es falso)
GOOGLE_API_KEY=... npm run t01:gemini  # el mismo filtro con Gemini real
docker compose up -d                   # Postgres (solo en esta máquina)
npm run ingesta                        # baja de INPE los últimos 3 días y muestra un resumen
```

Con la base levantada, `DATABASE_URL=postgres://agente:agente-local@localhost:5432/agente npm test` también corre las
pruebas de la base y la compuerta de punta a punta. Node 22 o más. Las variables están en [.env.example](.env.example).

| Comando | Para qué |
|---|---|
| `npm start` | el agente: webhook en `:3000` y consola en `:3001` (usuario y clave de `.env`; `?proyector=1` para la pantalla grande) |
| `npm run reiniciar-demo -- --si` | deja la escalera en cero antes de la charla (conserva los datos de INPE) |
| `npm run carga -- --conversaciones 300` | prueba de carga contra un PulseChat falso (ver el encabezado de `scripts/carga.ts`) |
| `npm run borrar-telefonos -- --si` | después del evento: borra contactos, suscripciones y planes |

Con `GEMINI_MODEL=falso` el agente usa un modelo de ensayo, determinista y sin red, para practicar sin gastar Gemini.
`docker build .` arma la imagen; `docker build --target prueba .` corre la compuerta.

### Por WhatsApp (sandbox de PulseChat)

El agente corre en tu máquina y habla por WhatsApp a través de la API de PulseChat. Para desarrollar alcanza el
**sandbox**: un número compartido al que te unís desde tu teléfono, sin línea propia.

#### Tu cuenta de developer, gratis y con enlace mágico

Para usar el número de pruebas (sandbox) de WhatsApp no hace falta una línea propia ni una tarjeta: te registrás como
developer con tu correo.

1. Entrá a https://pulsechat.hekanex.com/auth/login y tocá **Enviar enlace mágico**.
2. Escribí tu correo. Te llega un enlace que vale 15 minutos y sirve una sola vez; al abrirlo se crea tu cuenta de
   developer, sin contraseña.
3. En **Desarrolladores** creás tu clave de test (`nx_test_…`), ves tu código de unión y el número del sandbox, y
   configurás tu webhook.

Al registrarte aceptás los [términos para developers](https://hekanex.com/legal/terminos-developers).

1. `ngrok http 3000` para que PulseChat llegue a tu máquina (con el dominio fijo gratis de ngrok, la URL no cambia).
2. En el panel de developers de PulseChat (con la cuenta del paso anterior): una clave **de test** (`nx_test_…`) y un webhook `v2` de **todas las
   líneas** con `message.received`, apuntando a `https://<tu-url-de-ngrok>/webhook`. Guardá el secreto: se ve una
   sola vez. Al crear la clave, el selector «Modo» viene en Live: elegí **Test**. La URL de ngrok copiala de
   `http://127.0.0.1:4040`, no de la terminal (ahí puede verse cortada). Usá una cuenta sin líneas reales: ese webhook recibe también lo que entra por las líneas reales de la
   cuenta. El agente igual atiende solo la suya (el sandbox, o `PULSECHAT_INSTANCE_ID`) y no procesa el resto.
3. `cp .env.example .env` y completá `GOOGLE_API_KEY`, `PULSECHAT_API_KEY` y `PULSECHAT_WEBHOOK_SECRET`.
4. `docker compose up -d` y `npm start`: carga INPE, levanta el webhook en `:3000` y te dice el código para unirte.
5. Desde tu WhatsApp, mandá `join <código>` al número del sandbox y preguntá, por ejemplo, «¿cuántos focos de calor hubo ayer en
   Chiquitos?». La sesión dura 72 horas, con hasta 50 respuestas por día.

Para una línea real: `PULSECHAT_API_KEY=nx_live_…` y `PULSECHAT_INSTANCE_ID=<id de la instancia>`. El código no cambia.

## Licencia

MIT © Hekanex. Clonalo, cambiá el dominio por el tuyo y quedate con la gobernanza.
