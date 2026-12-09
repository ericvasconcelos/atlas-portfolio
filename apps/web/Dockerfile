FROM oven/bun:1.4.5
ARG WEB_ORIGIN=http://localhost:3010
ENV WEB_ORIGIN=${WEB_ORIGIN}
WORKDIR /workspace/apps/web
COPY apps/web/package.json apps/web/bun.lock ./
RUN bun install --frozen-lockfile
COPY apps/web ./
COPY packages/contracts /workspace/packages/contracts
RUN bun run contracts:check && bun run build
CMD ["bun", "run", "start"]
