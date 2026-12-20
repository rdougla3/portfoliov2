# Ross Douglas Portfolio Monorepo

An interactive Analog / HDZero FPV × Hardware Lab portfolio featuring professional experience, makerspace builds, live Cloudflare Workers multi-agent research verification, and the shared Docker backend stack (`gateway` + `collision-lab`) powering both v1 and v2 portfolios.

- **Portfolio v2:** https://portfoliov2.observalabs.link/
- **Portfolio v1 (shared backend):** https://portfolio.observalabs.link/

## Workbenches & Features

- **Research Verifier Agent (`/projects/research-agent/`):** Multi-round web search, gap synthesis, APA7 report generation, and deterministic + LLM claim-level citation verification running natively on Cloudflare Workers + Vertex AI + Tavily. Includes 4 free Flight-Recorder demo replays plus pass-gated live SSE execution.
- **Collision Lab (`/projects/collision-lab/` & `/lab/`):** Interactive LiDAR steering preview and airlock to the full-stack TypeScript + Python/PyTorch robotics simulator (`services/collision-lab/`).
- **GAN MNIST Latent Synthesizer (`/projects/gan-mnist/`):** A 2.45M-parameter PyTorch generator reconstructed in `Float32Array` tensors (~2ms/pass) for 60fps `slerp` latent-space drift and 2D subspace scrubbing, backed by SHA-256 versioned weights (`services/gateway/`).
- **Mutation Binary Fuzzer (`/projects/binary-fuzzer/`):** Deterministic `XorShift32` binary mutator with speed throttling, single-step inspection, byte heatmaps, and `SIGSEGV` crash reproduction artifacts.
- **Image Steganography & LSB X-Ray (`/projects/steganography/`):** CRC-32 framed UTF-8 encoding inside the 2 least-significant RGB bits with a draggable Bit-Plane Neon X-Ray scanner.
- **Makerspace Cutting-Mat (`/about/`) & OSD Playground (`/playground/`):** Curated, EXIF-sanitized hobby workbench with `2.4×` Optical Loupe, 5-stage BK Dilemma / KEA split-keyboard story deck, WebGL2 flight-grid shader tuner, and opt-in procedural Web Audio synth.

Shareable URL overrides: append `?vtx=bench` (clean/no-motion recruiter view), `?vtx=hdzero` (default crisp digital OSD), or `?vtx=analog` (5.8GHz barrel warp, chroma bleed, and multipath tearing) to any URL.

## Architecture & CI/CD

```mermaid
flowchart TD
    PR["Pull Request"] -->|"CI + @rdougla3 Owner Gate"| AutoMerge["Squash Auto-Merge -> main"]
    AutoMerge -->|"Frontend paths changed"| CFBuilds["Cloudflare Workers Builds"]
    CFBuilds -->|"deploy"| Worker["Cloudflare Worker: ross-portfoliov2"]
    AutoMerge -->|"Backend / Daemon paths changed"| BackendCD["GitHub Deployments -> Local CD Agent"]
    BackendCD -->|"rolling build -> health -> reload -> prune"| Router["portfolio-router (Nginx :8081)"]

    Browser["Browser"] --> Worker
    subgraph Cloudflare["Cloudflare Edge"]
        Worker -->|"HTML, WOFF2, WebGL2, Audio, Photos"| Assets["Workers Static Assets"]
        Worker -->|"/api/research/* & /p/:token"| Agent["Research Agent + QuotaGuard / RecruiterHub DOs"]
        Worker -->|"/lab/* & versioned GAN weights"| Tunnel["Cloudflare Tunnel"]
    end

    subgraph Server["Self-Hosted Backend Stack"]
        Tunnel --> Router
        Router -->|"rolling release"| Gateway["portfolio-gateway: 51 MiB GAN Weights"]
        Router -->|"rolling release"| Lab["portfolio-collision-lab: Node 22 + PyTorch"]
    end
```

### Continuous Integration & Deployment

1. **Branch Protection & Auto-Merge:** Direct pushes to `main` are blocked. Every PR runs `.github/workflows/ci.yml` (frontend metadata gate, Worker dry-run bundle, Collision Lab simulation/workspace tests, deployment controller tests, and production Docker builds + container health checks) alongside `.github/workflows/pr-owner-gate.yml` (requiring `@rdougla3` authorship or approval, then automatically squash-merging once green).
2. **Frontend CD:** Cloudflare Workers Builds deploys `ross-portfoliov2` automatically on `main` pushes that touch frontend or Worker paths (skipping backend-only commits).
3. **Rolling Backend & Daemon CD:** `.github/workflows/backend-deploy.yml` creates a credential-free GitHub Deployment request picked up outbound-only by the host's `portfoliov2-backend-cd.service` (`tooling/deployment/`). Input trees are fingerprinted independently:
   - Changed `services/gateway` or `services/collision-lab` builds a candidate container while live traffic continues uninterrupted, verifies direct health, hot-reloads `portfolio-router`, verifies routed health, and stops/removes the superseded container.
   - Changed daemon scripts (`tooling/deployment/` or `services/daemon/`) sync atomically and trigger an orderly daemon restart.

## Replicating the Backend on a Fresh Machine

The repository is self-contained (including the pre-compressed 22 MiB GAN weights archive verified against `gan-model.json` at build time). To run the shared backend stack locally on `127.0.0.1:8081`:

```bash
git clone https://github.com/rdougla3/portfoliov2.git
cd portfoliov2
docker compose up -d --build
curl -fsS http://127.0.0.1:8081/healthz
curl -fsS http://127.0.0.1:8081/api/health
```

For production hosts running rolling zero-downtime CD behind `compose.stack.yaml`, initialize the host controller using `tooling/deployment/backend_install.py` and a private host config modeled on `tooling/deployment/backend-config.example.json`.

## Worker Secrets & Recruiter Access Passes

Paid live endpoints (`/api/research/run`) are protected by stateless HMAC-SHA256 signed URL passes (`?pass=...`), Cloudflare's PoP rate limiter (`4 runs / 60s`), and the `QuotaGuard` SQLite Durable Object (per-pass run budget + global monthly circuit breaker).

```bash
npm run mint-pass -- --gen-secret
npx wrangler secret put ACCESS_SIGNING_SECRET
npx wrangler secret put VERTEX_API_KEY
npx wrangler secret put TAVILY_API_KEY

# Mint a time-limited, quota-capped recruiter URL locally:
ACCESS_SIGNING_SECRET="<your-secret>" npm run mint-pass -- --label "recruiter-name" --days 30 --quota 25 --vtx hdzero

# Or provision per-application short-link minting (/api/passes/mint, /p/:token, /api/passes/events):
npm run publish-pass-secrets -- --callback-key "<reactive-apply-api-key>"
```

## Monorepo Structure

| Path | Purpose |
| --- | --- |
| `src/`, `public/` | Astro pages, persistent FPV HUD shell, WebGL2 shaders, EXIF-sanitized photos, and browser workbenches |
| `cloudflare/`, `wrangler.json` | TypeScript Worker (`worker.ts`), `QuotaGuard` & `RecruiterHub` SQLite Durable Objects, and `research-agent` SSE graph |
| `services/gateway/` | Unprivileged Nginx weights server + deterministic `gan-generator-weights.json.gz` verified against `gan-model.json` |
| `services/collision-lab/` | Full-stack TypeScript + Python/PyTorch LiDAR simulation, dataset collection, balancing, and neural training service |
| `tooling/deployment/` | Outbound-only CI-gated rolling Docker rollout controller, host polling agent, installer, and unit tests |
| `compose.yaml` | Standalone one-command backend Docker Compose stack for fresh machines |
| `compose.stack.yaml` | Stable `portfolio-router` Compose service for production rolling backend CD |
| `.github/workflows/` | `ci.yml`, `pr-owner-gate.yml` (owner gate + squash auto-merge), and `backend-deploy.yml` |
