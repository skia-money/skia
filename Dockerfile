FROM oven/bun:1

WORKDIR /app

COPY package.json bun.lock ./
RUN bun install

COPY . .

# Prisma client must exist before `next build` — route modules import
# @prisma/client via src/lib/db.ts, and the client is generated code.
# A build-time DATABASE_URL is set so module-scope PrismaClient
# instantiation does not throw during page-data collection.
ENV DATABASE_URL="file:/app/prod.db"
RUN bunx prisma generate && bun run build

ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

EXPOSE 3000

# Single-stage on purpose: the standalone output does not trace the prisma
# CLI, so a slim runtime stage cannot create the SQLite schema. Keeping the
# full toolchain lets the container self-provision its database on every
# boot (ephemeral demo DB; add a Fly volume at /app for persistence later).
CMD bunx prisma db push && bun .next/standalone/server.js
