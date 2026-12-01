FROM node:22-bookworm-slim AS portal
WORKDIR /src
COPY apps/portal/package.json apps/portal/package-lock.json ./apps/portal/
RUN npm ci --prefix apps/portal
COPY apps/portal ./apps/portal
COPY services/runtime/reference ./services/runtime/reference
RUN npm run build:simulator --prefix apps/portal

FROM rust:1.100-bookworm AS build
WORKDIR /src
COPY services/runtime/Cargo.toml services/runtime/Cargo.lock ./services/runtime/
COPY services/runtime ./services/runtime
RUN cargo build --release --locked --manifest-path services/runtime/Cargo.toml --bin mes-api

FROM debian:bookworm-slim
WORKDIR /app
RUN mkdir -p /tmp/mes-data
COPY --from=build /src/services/runtime/target/release/mes-api /app/mes-api
COPY --from=portal /src/apps/portal/dist-simulator /app/portal
ENV PORT=80 \
    MES_PORT=80 \
    MES_PUBLIC_DEMO=1 \
    MES_PUBLIC_DEMO_ORIGIN=https://mes-api-demo.vercel.app \
    MES_DEMO_DATABASE_URL=sqlite::memory: \
    MES_PORTAL_DIR=/app/portal \
    MES_DATA_DIR=/tmp/mes-data
EXPOSE 80
CMD ["/app/mes-api"]
