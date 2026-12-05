# Imagem unica para api, worker, gateway, migrate, seed e testes.
# O avaliador precisa apenas de Docker: nenhum runtime alem do Node roda na maquina dele.
FROM node:22-alpine

# tzdata permite que APP_TIME_ZONE (America/Sao_Paulo) resolva dentro do container.
# curl serve ao healthcheck do compose.
RUN apk add --no-cache tzdata curl

WORKDIR /app

# Camada de dependencias: muda so quando o lockfile muda.
COPY package.json package-lock.json ./
# devDependencies entram de proposito: os gates rodam typecheck e testes na imagem.
RUN npm ci --include=dev

COPY tsconfig.json ./
COPY src ./src
COPY tests ./tests
COPY gates ./gates

ENV NODE_ENV=production
ENV TZ=America/Sao_Paulo

CMD ["npm", "run", "api"]
