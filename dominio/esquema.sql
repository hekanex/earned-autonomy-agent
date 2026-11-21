-- Focos de calor de INPE (dominio/). Idempotente: el arranque lo aplica siempre.

-- Cada vez que se baja el archivo de un día. El archivo del día en curso crece: cada versión nueva es una carga nueva.
CREATE TABLE IF NOT EXISTS cargas (
  id            serial PRIMARY KEY,
  fecha         date NOT NULL,                       -- día del archivo de INPE (UTC)
  archivo       text NOT NULL,
  filas_bolivia integer NOT NULL,
  hash          text NOT NULL,                       -- sha256 del archivo: si no cambió, no se vuelve a cargar
  cargada_en    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (fecha, hash)
);

-- Una fila por detección de INPE en Bolivia. Para Bolivia, `municipio` trae la provincia y `estado` el departamento.
CREATE TABLE IF NOT EXISTS focos (
  id              text PRIMARY KEY,                  -- el id de INPE
  fecha           date NOT NULL,                     -- día del archivo
  detectado_en    timestamptz NOT NULL,              -- data_hora_gmt
  lat             double precision NOT NULL,
  lon             double precision NOT NULL,
  satelite        text NOT NULL,
  departamento    text NOT NULL,
  provincia       text NOT NULL,
  dias_sin_lluvia integer,
  precipitacion   double precision,
  riesgo_fuego    double precision,                  -- de 0 a 1
  frp             double precision,                  -- MW
  carga_id        integer NOT NULL REFERENCES cargas (id)
);

CREATE INDEX IF NOT EXISTS focos_fecha_lugar ON focos (fecha, departamento, provincia);

-- Quienes le escriben al agente. El teléfono va cifrado (AES-256-GCM) y se busca por un HMAC: la base sola no lo revela.
-- Todo se borra después del evento (npm run borrar-telefonos).
CREATE TABLE IF NOT EXISTS contactos (
  id               serial PRIMARY KEY,
  hash             text NOT NULL UNIQUE,
  telefono_cifrado text NOT NULL,
  nombre           text,
  alta             timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS suscripciones (
  contacto_id  integer NOT NULL REFERENCES contactos (id) ON DELETE CASCADE,
  departamento text NOT NULL,
  provincia    text NOT NULL,
  alta         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (contacto_id, departamento, provincia)
);

-- Cada alerta enviada a los suscriptores de una provincia.
CREATE TABLE IF NOT EXISTS difusiones (
  id            serial PRIMARY KEY,
  departamento  text NOT NULL,
  provincia     text NOT NULL,
  fecha         date NOT NULL,
  detecciones   integer NOT NULL,
  texto         text NOT NULL,
  destinatarios integer NOT NULL,
  enviados      integer NOT NULL DEFAULT 0,
  enviada_en    timestamptz NOT NULL DEFAULT now()
);
