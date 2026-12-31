FROM rust:1.83-bookworm AS builder
WORKDIR /app
COPY Cargo.toml ./
COPY Cargo.lock* ./
COPY src ./src
RUN cargo build --release && strip /app/target/release/pingdart-mail-engine

FROM debian:bookworm-slim AS runtime
RUN apt-get update \
  && apt-get install -y --no-install-recommends curl ca-certificates libcap2-bin \
  && rm -rf /var/lib/apt/lists/* \
  && groupadd -r pingmail \
  && useradd -r -g pingmail -s /usr/sbin/nologin pingmail \
  && mkdir -p /data/mail /data/attachments /data/dkim /data/certs /data/logs /app/data \
  && chown -R pingmail:pingmail /data /app
COPY --from=builder /app/target/release/pingdart-mail-engine /usr/local/bin/pingdart-mail-engine
RUN setcap 'cap_net_bind_service=+ep' /usr/local/bin/pingdart-mail-engine
USER pingmail
EXPOSE 25 465 587 110 143 993 995 8080
HEALTHCHECK --interval=15s --timeout=5s --retries=5 CMD curl -fsS http://127.0.0.1:8080/internal/health || exit 1
CMD ["pingdart-mail-engine"]
