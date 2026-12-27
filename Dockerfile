FROM oven/bun:1 AS build
WORKDIR /app
COPY package.json bun.lock ./
COPY apps ./apps
COPY packages ./packages
COPY tsconfig.json biome.json ./
COPY Dockerfile ./
RUN --mount=type=cache,target=/root/.bun/install/cache bun install --frozen-lockfile
RUN bun run --cwd apps/web build
RUN bun run --cwd apps/server build

FROM oven/bun:1
WORKDIR /app
COPY --from=build /app ./
EXPOSE 3000
CMD ["bun", "apps/server/src/index.ts"]
