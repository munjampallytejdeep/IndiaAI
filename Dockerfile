FROM node:22-bookworm-slim AS manifests
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json prisma.config.ts ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/contracts/package.json packages/contracts/
COPY packages/commerce/package.json packages/commerce/
COPY packages/db/package.json packages/db/
COPY packages/db/prisma packages/db/prisma

FROM manifests AS build
RUN npm ci
COPY . .
RUN npx prisma generate && npm run build

FROM manifests AS runtime
ENV NODE_ENV=production
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/apps/server/dist apps/server/dist
COPY --from=build /app/apps/web/dist apps/web/dist
RUN mkdir data && chown node:node data
USER node
EXPOSE 3000
# Run `npm run release` once per deploy (migrate, fetch verified data, seed) before starting.
CMD ["node", "apps/server/dist/index.js"]
