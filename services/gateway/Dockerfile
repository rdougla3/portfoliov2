FROM nginx:1.28-alpine

ARG APP_REVISION=dev
ENV APP_REVISION=${APP_REVISION}

COPY gan-model.json /tmp/gan-model.json
COPY services/gateway/models/gan-generator-weights.json.gz /usr/share/nginx/html/assets/models/gan-generator-weights.json.gz

RUN set -eu; \
    rm -f /usr/share/nginx/html/index.html /usr/share/nginx/html/50x.html; \
    expected_sha="$(sed -n 's/.*"sha256":[[:space:]]*"\([a-f0-9]*\)".*/\1/p' /tmp/gan-model.json)"; \
    expected_bytes="$(sed -n 's/.*"bytes":[[:space:]]*\([0-9]*\).*/\1/p' /tmp/gan-model.json)"; \
    cd /usr/share/nginx/html/assets/models; \
    gzip -d -k gan-generator-weights.json.gz; \
    actual_sha="$(sha256sum gan-generator-weights.json | awk '{print $1}')"; \
    actual_bytes="$(wc -c < gan-generator-weights.json | tr -d ' ')"; \
    if [ "$actual_sha" != "$expected_sha" ] || [ "$actual_bytes" != "$expected_bytes" ]; then \
        echo "GAN weights integrity mismatch: expected ${expected_sha} (${expected_bytes}B), got ${actual_sha} (${actual_bytes}B)" >&2; \
        exit 1; \
    fi; \
    weights_hash="$(printf '%s' "$actual_sha" | cut -c1-16)"; \
    ln gan-generator-weights.json "gan-generator-weights-${weights_hash}.json"; \
    ln gan-generator-weights.json.gz "gan-generator-weights-${weights_hash}.json.gz"; \
    mkdir -p /usr/share/nginx/html/api; \
    printf '{"status":"healthy","service":"gateway","revision":"%s","weights_sha256":"%s","weights_url":"/assets/models/gan-generator-weights-%s.json"}\n' \
        "$APP_REVISION" "$actual_sha" "$weights_hash" > /usr/share/nginx/html/api/gateway-health.json; \
    chmod -R a+rX /usr/share/nginx/html; \
    rm -f /tmp/gan-model.json

COPY services/gateway/nginx.weights.conf /etc/nginx/weights.conf
COPY services/gateway/nginx.standalone.conf /etc/nginx/standalone.conf

USER 101:101
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD ["wget", "-qO-", "http://127.0.0.1:8080/api/gateway-health"]

ENTRYPOINT ["nginx"]
CMD ["-c", "/etc/nginx/weights.conf", "-g", "daemon off;"]
