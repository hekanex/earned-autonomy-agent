# dominio/

El negocio, sin IA. Es la implementación del contrato de `herramientas/`; el arranque la conecta al agente por
`index.ts`. Para otro negocio se reemplaza esta carpeta (README, «Cambiá el negocio por el tuyo»).

- `index.ts`: el punto de entrada. `crearDominio` devuelve el negocio, la difusión, la carga de INPE (al arrancar y
  cada hora) y el guion del modelo de ensayo; además las tablas que vacía `reiniciar-demo` y lo que borra
  `borrar-telefonos`.
- `inpe.ts`: el CSV diario de focos de calor de INPE para Sudamérica, filtrado a Bolivia. Para Bolivia, la columna
  `municipio` trae la provincia y `estado` el departamento.
- `focos.ts`: la carga (cada versión nueva del archivo del día es una carga, sin duplicar focos) y la **consulta
  directa**, que implementa `consultar_focos`. Las respuestas van por provincia y departamento; un municipio conocido se
  responde por su provincia, y un nombre que está en dos departamentos (Cercado, o «San Ignacio») vuelve como ambiguo.
- `juez.ts`: el **oráculo**. Entiende la pregunta sin IA (qué lugar y qué día), la contesta con la consulta directa y
  la compara con el borrador del agente. No juzga lo que no sabe contestar solo (un saludo, dos lugares a la vez).
- `contactos.ts`: contactos y suscripciones. El teléfono se guarda cifrado (AES-256-GCM) y se busca por un HMAC.
- `negocio.ts`: el `Negocio` que recibe el agente (la consulta, el juez, preparar y ejecutar las escrituras con
  recibo) y la `Difusion` (los borradores de alerta del día para los suscriptores de cada provincia).
- `ensayo.ts`: el guion del modelo de ensayo (`GEMINI_MODEL=falso`), para la prueba de carga y la compuerta.
- `ingesta.ts`: `npm run ingesta`, carga a mano los días de INPE y muestra un resumen.

Fuente: INPE — Programa Queimadas. Demostración: no es una alerta oficial.

`agente/`, `canal/`, `base/` y `consola/` nunca importan esta carpeta (`npm run check:frontera`).
