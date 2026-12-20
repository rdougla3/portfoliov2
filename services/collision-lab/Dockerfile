FROM node:22-bookworm-slim

ARG APP_REVISION=dev
ENV APP_REVISION=${APP_REVISION} \
    HOST=0.0.0.0 \
    PORT=5173 \
    COLLISION_RUNTIME_DIR=/app/.runtime

RUN apt-get update && \
    apt-get install -y --no-install-recommends python3 python3-venv && \
    rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package*.json ./
RUN npm ci --no-audit --no-fund

RUN python3 -m venv .venv && \
    .venv/bin/pip install --no-cache-dir --upgrade pip && \
    .venv/bin/pip install --no-cache-dir torch --index-url https://download.pytorch.org/whl/cpu --extra-index-url https://pypi.org/simple

COPY training/requirements.txt /tmp/training-requirements.txt
RUN .venv/bin/pip install --no-cache-dir -r /tmp/training-requirements.txt && rm -f /tmp/training-requirements.txt

COPY . .
RUN npm run build && \
    npm run example:restore && \
    node scripts/version-assets.mjs && \
    mkdir -p /app/.runtime && \
    chown -R node:node /app/.runtime

USER node
EXPOSE 5173

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:5173/api/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"]

CMD ["node", "dist/server.js"]
