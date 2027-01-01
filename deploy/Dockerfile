# Runs a project made with `bun run new`. Build it in the project's folder. See docs/deploying.md.
FROM oven/bun:1.5.0-slim@sha256:87bb0c95059d336a4f0eeb75385e4035a6027e7323ac0d91587c2fa83e44123d AS packages
WORKDIR /app
COPY package.json bun.lock ./
COPY vendor ./vendor
# Without "peer", it leaves out a second copy of Bun that a build tool asks for.
RUN bun install --frozen-lockfile --production --omit=peer

FROM oven/bun:1.5.0-slim@sha256:87bb0c95059d336a4f0eeb75385e4035a6027e7323ac0d91587c2fa83e44123d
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
