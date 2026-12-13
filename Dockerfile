# API server (Coolify app 1). Node runs the TypeScript directly (type stripping); no build step.
FROM node:26-bookworm-slim
RUN npm install -g pnpm@10.33.3
WORKDIR /app
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --prod --frozen-lockfile --ignore-scripts
# server/ imports from src/ (shared, world, sky, boat, fishing, ...): copy it whole (2 MB; assets live in public/, not here).
COPY server ./server
COPY src ./src
ENV NODE_ENV=production PORT=3000 DB_PATH=/app/data/sails.db
RUN mkdir -p /app/data && chown node:node /app/data
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node","-e","fetch('http://127.0.0.1:3000/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node","server/main.ts"]
