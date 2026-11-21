# dominio/

El negocio, sin IA.

- `inpe.ts`: el CSV diario de focos de calor de INPE para Sudamérica, filtrado a Bolivia. Para Bolivia, la columna
  `municipio` trae la provincia y `estado` el departamento.
- `focos.ts`: la carga (cada versión nueva del archivo del día es una carga, sin duplicar focos) y la **consulta
  directa**, que implementa `consultar_focos`. Las respuestas van por provincia y departamento; un municipio conocido se
  responde por su provincia, y un nombre que está en dos departamentos (Cercado, o «San Ignacio») vuelve como ambiguo.
- `juez.ts`: el **oráculo**. Entiende la pregunta sin IA (qué lugar y qué día), la contesta con la consulta directa y
  la compara con el borrador del agente. No juzga lo que no sabe contestar solo (un saludo, dos lugares a la vez).
- `contactos.ts`: contactos y suscripciones. El teléfono se guarda cifrado (AES-256-GCM) y se busca por un HMAC.
- `negocio.ts`: lo que el agente ve por `herramientas/negocio.ts` (preparar y ejecutar las escrituras, con recibo) y
  los borradores de alerta para la difusión.

Fuente: INPE — Programa Queimadas. Demostración: no es una alerta oficial.

`agente/` nunca importa esta carpeta (`npm run check:frontera`).
