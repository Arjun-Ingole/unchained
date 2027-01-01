# Runs a project made with `bun run new`. Build it in the project's folder. See docs/deploying.md.
FROM oven/bun:1.4.3-slim@sha256:14a223fa35747ec728bce300ef85888bc5f7958164d15bbba6a54b22b52a3288 AS packages
WORKDIR /app
COPY package.json bun.lock ./
COPY vendor ./vendor
# Without "peer", it leaves out a second copy of Bun that a build tool asks for.
RUN bun install --frozen-lockfile --production --omit=peer

FROM oven/bun:1.4.3-slim@sha256:14a223fa35747ec728bce300ef85888bc5f7958164d15bbba6a54b22b52a3288
WORKDIR /app
ENV NODE_ENV=production
# Everything belongs to root, so the app can't change its own code.
COPY --from=packages /app/node_modules ./node_modules
COPY . .
USER bun
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s \
  CMD ["bun", "-e", "process.exit((await fetch('http://127.0.0.1:3000/healthz')).ok ? 0 : 1)"]
CMD ["bun", "server.ts"]
