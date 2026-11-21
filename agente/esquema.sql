-- El gobierno del agente (agente/). Idempotente: el arranque lo aplica siempre.

-- Ajustes que sobreviven a un reinicio: el interruptor de pánico.
CREATE TABLE IF NOT EXISTS ajustes (
  clave       text PRIMARY KEY,
  valor       jsonb NOT NULL,
  cambiado_en timestamptz NOT NULL DEFAULT now()
);

-- El nivel vigente de cada función. Sin fila, rige el nivel inicial del catálogo.
CREATE TABLE IF NOT EXISTS niveles (
  funcion          text PRIMARY KEY,
  nivel            text NOT NULL CHECK (nivel IN ('sugerir', 'confirmar', 'ejecutar_solo')),
  marca_reversible boolean NOT NULL DEFAULT false,
  cambiado_en      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS cambios_nivel (
  id      serial PRIMARY KEY,
  funcion text NOT NULL,
  de      text NOT NULL,
  a       text NOT NULL,
  motivo  text NOT NULL,
  quien   text NOT NULL,                             -- sistema u operador
  en      timestamptz NOT NULL DEFAULT now()
);

-- Cada caso juzgado: acuerdo o corrección, con su motivo. `origen` separa los casos reales de los precargados.
CREATE TABLE IF NOT EXISTS evidencia (
  id            serial PRIMARY KEY,
  funcion       text NOT NULL,
  turno_id      integer,
  acuerdo       boolean NOT NULL,
  motivo        text NOT NULL,
  nivel         text NOT NULL,
  origen        text NOT NULL DEFAULT 'real' CHECK (origen IN ('real', 'sintetico')),
  escritura_mal boolean NOT NULL DEFAULT false,
  en            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS evidencia_funcion ON evidencia (funcion, id DESC);

-- La traza de cada turno: qué vio el modelo, qué se quitó y por qué, qué decidió, el nivel, el recibo y el juez.
-- Sin teléfonos: la conversación es un hash.
CREATE TABLE IF NOT EXISTS turnos (
  id           serial PRIMARY KEY,
  conversacion text NOT NULL,
  en           timestamptz NOT NULL DEFAULT now(),
  entrante     text,
  respuesta    text,
  traza        jsonb NOT NULL DEFAULT '{}',
  ms           integer
);

-- Planes congelados de «confirmar»: se ejecuta exactamente este plan, con su hash, si el mismo contacto toca «Sí».
CREATE TABLE IF NOT EXISTS planes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contacto_id integer NOT NULL,
  funcion     text NOT NULL,
  argumentos  jsonb NOT NULL,
  resumen     text NOT NULL,
  hash        text NOT NULL,
  estado      text NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'aceptado', 'rechazado', 'vencido', 'invalido')),
  recibo      jsonb,
  creado_en   timestamptz NOT NULL DEFAULT now(),
  resuelto_en timestamptz
);

-- La bandeja del operador: escrituras en «sugerir» y difusiones.
CREATE TABLE IF NOT EXISTS bandeja (
  id          serial PRIMARY KEY,
  tipo        text NOT NULL CHECK (tipo IN ('escritura', 'difusion')),
  funcion     text NOT NULL,
  contacto_id integer,
  argumentos  jsonb NOT NULL DEFAULT '{}',
  borrador    text NOT NULL,
  datos       jsonb NOT NULL DEFAULT '{}',
  estado      text NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'aprobada', 'editada', 'rechazada')),
  texto_final text,
  creado_en   timestamptz NOT NULL DEFAULT now(),
  resuelto_en timestamptz
);
