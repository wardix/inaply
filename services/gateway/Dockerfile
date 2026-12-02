FROM golang:1.18-alpine AS builder
WORKDIR /src
COPY go.mod ./
COPY . .
RUN CGO_ENABLED=0 go build -ldflags="-s -w" -o /out/inaply-gateway ./cmd/gateway

FROM alpine:3.19
RUN apk add --no-cache nftables ca-certificates \
    && addgroup -S inaply \
    && adduser -S -G inaply inaply \
    && mkdir -p /var/lib/inaply \
    && chown -R inaply:inaply /var/lib/inaply
COPY --from=builder /out/inaply-gateway /usr/local/bin/inaply-gateway
USER inaply
EXPOSE 8080/tcp 5353/udp 1900/udp
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/healthz >/dev/null 2>&1 || exit 1
ENTRYPOINT ["/usr/local/bin/inaply-gateway"]
