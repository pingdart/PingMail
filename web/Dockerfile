FROM node:22-alpine AS builder
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN mkdir -p /app/public && npm run build && find /app/.next -name "*.map" -type f -delete

FROM node:22-alpine AS runtime
WORKDIR /app
RUN apk add --no-cache curl \
  && addgroup -S pingmail \
  && adduser -S -G pingmail pingmail \
  && mkdir -p /app/data /tmp \
  && chown -R pingmail:pingmail /app /tmp
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=builder --chown=pingmail:pingmail /app/.next/standalone ./
COPY --from=builder --chown=pingmail:pingmail /app/.next/static ./.next/static
COPY --from=builder --chown=pingmail:pingmail /app/public ./public
USER pingmail
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --retries=5 CMD curl -fsS http://127.0.0.1:3000/api/v1/server/health || exit 1
CMD ["node", "server.js"]
