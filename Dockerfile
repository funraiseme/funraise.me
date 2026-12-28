FROM oven/bun:1.5.0@sha256:01967713f1169462f5d7a800801b3371a1061262bb44b9425a9049cee5d8eed8 AS bun

# GlideMQ's native speedkey dependency requires recent glibc.
FROM node:26-trixie-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS runtime
WORKDIR /app
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
ENV NEXT_TELEMETRY_DISABLED=1
RUN chown node:node /app
USER node

FROM runtime AS dependencies
COPY --chown=node:node package.json bun.lock bunfig.toml tsconfig.json ./
RUN bun install --frozen-lockfile

FROM dependencies AS server-build
COPY --chown=node:node backend/ ./backend/
RUN bun run build:api && bun run build:worker

FROM runtime AS compiled
COPY --from=server-build /app/node_modules/@libpg-query/parser/wasm/libpg-query.wasm ./node_modules/@libpg-query/parser/wasm/libpg-query.wasm

FROM compiled AS api
COPY --from=server-build /app/dist/api ./api
ENV NODE_ENV=production PORT=3200
EXPOSE 3200
CMD ["./api"]

FROM compiled AS worker
COPY --from=server-build /app/dist/worker-api ./worker-api
ENV NODE_ENV=production
CMD ["./worker-api"]

FROM runtime AS production
COPY --chown=node:node package.json bun.lock bunfig.toml tsconfig.json ./
RUN bun install --production --frozen-lockfile
ENV NODE_ENV=production

FROM production AS migrate
COPY --chown=node:node backend/data-stores/psql/ ./backend/data-stores/psql/
CMD ["bun", "run", "db:migrate"]

FROM dependencies AS web-build
ARG API_ORIGIN
COPY --chown=node:node web/ ./web/
RUN test -n "$API_ORIGIN" && bun run build:web

FROM production AS web
COPY --from=web-build --chown=node:node /app/web/ ./web/
EXPOSE 3100
CMD ["bun", "--bun", "next", "start", "web", "-H", "0.0.0.0", "-p", "3100"]
