# syntax=docker/dockerfile:1.7
# Single image: Fastify API plus the built React PWA. Data lives in /data.

FROM oven/bun:1.4.4-debian AS build
WORKDIR /app

COPY package.json bun.lock ./
COPY packages/core/package.json packages/core/package.json
COPY apps/server/package.json apps/server/package.json
COPY apps/web/package.json apps/web/package.json
RUN bun install --frozen-lockfile

COPY . .
RUN bun --bun run typecheck && bun --bun run build

# Bun memasang swagger-ui-dist sebagai symlink ke store .bun; dereference agar bisa di-COPY.
RUN cp -aL apps/server/node_modules/swagger-ui-dist /app/swagger-ui-dist

FROM oven/bun:1.4.4-debian AS runtime
WORKDIR /app

LABEL org.opencontainers.image.title="MalamIn" \
      org.opencontainers.image.description="Adaptive activity planner; Fastify API and React PWA" \
      org.opencontainers.image.licenses="NOASSERTION"

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3040 \
    MALAMIN_WEB_DIR=/app/web

RUN groupadd --system --gid 10001 malamin \
    && useradd --system --uid 10001 --gid malamin --home-dir /app --no-create-home --shell /usr/sbin/nologin malamin \
    && mkdir -p /data \
    && chown -R malamin:malamin /data

COPY --from=build --chown=malamin:malamin /app/apps/server/dist /app/server
COPY --from=build --chown=malamin:malamin /app/apps/web/dist /app/web
COPY --from=build --chown=malamin:malamin /app/swagger-ui-dist /app/node_modules/swagger-ui-dist

USER malamin
EXPOSE 3040
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD ["bun", "-e", "fetch('http://127.0.0.1:3040/healthz').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]

CMD ["bun", "server/main.js"]
