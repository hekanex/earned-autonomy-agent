# dominio/

El negocio, sin IA.

- `inpe.ts`: el CSV diario de focos de calor de INPE para Sudamérica, filtrado a Bolivia. Para Bolivia, la columna
  `municipio` trae la provincia y `estado` el departamento.
- `focos.ts`: la carga (cada versión nueva del archivo del día es una carga, sin duplicar focos) y la **consulta
  directa**, que implementa `consultar_focos` y es el **oráculo**: la respuesta de la base que juzga la del agente. Las
  respuestas van por provincia y departamento; un municipio conocido se responde por su provincia, y un nombre que está
  en dos departamentos (Cercado, o «San Ignacio») vuelve como ambiguo.

Faltan contactos, suscripciones y difusiones. Fuente: INPE — Programa Queimadas. Demostración: no es una alerta oficial.

`agente/` nunca importa esta carpeta (`npm run check:frontera`).
