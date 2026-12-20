# API server (Coolify app 1). Node runs the TypeScript directly (type stripping); no build step.
FROM node:26-bookworm-slim AS deps
RUN npm install -g pnpm@10.33.3
WORKDIR /app
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --prod --frozen-lockfile --ignore-scripts

FROM node:26-bookworm-slim
# No package manager at runtime: npm's bundled deps (tar, ...) only add scanner findings.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
# server/ imports from src/ (shared, world, sky, boat, ...): copy it whole (2 MB; assets live in public/, not here).
COPY server ./server
COPY src ./src
ENV NODE_ENV=production PORT=3000 DB_PATH=/app/data/sails.db
RUN mkdir -p /app/data && chown node:node /app/data
USER node
EXPOSE 3000
HEALTHCHECK --interval=5s --timeout=5s --start-period=5s --retries=10 \
  CMD ["node","-e","fetch('http://127.0.0.1:3000/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node","server/main.ts"]
