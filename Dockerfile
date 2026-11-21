# La imagen del agente. Genérica: no trae claves ni nombres internos (las variables las pone quien la despliega).
#   docker build -t earned-autonomy-agent .
#   docker build --target prueba .     # la compuerta: tipos, frontera y pruebas sin base
FROM node:22-alpine AS base
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .

FROM base AS prueba
RUN npm run check

FROM base AS final
ENV NODE_ENV=production PORT=3000 CONSOLA_PUERTO=3001 CONSOLA_HOST=0.0.0.0
RUN chown -R node:node /app
USER node
EXPOSE 3000 3001
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:3000/salud || exit 1
CMD ["node", "--import", "tsx", "servidor/principal.ts"]
