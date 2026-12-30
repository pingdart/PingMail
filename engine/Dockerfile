FROM rust:1.83-bookworm AS builder
WORKDIR /app
COPY Cargo.toml ./
COPY src ./src
RUN cargo build --release

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates openssl && rm -rf /var/lib/apt/lists/*
COPY --from=builder /app/target/release/pingdart-mail-engine /usr/local/bin/pingdart-mail-engine
EXPOSE 25 465 587 110 143 993 995 8080
CMD ["pingdart-mail-engine"]
