# Ross Douglas Portfolio

An interactive Analog / HDZero FPV × Hardware Lab portfolio featuring professional experience, makerspace builds, and live machine-learning, systems, and multi-agent verification workbenches.

**Live site:** https://portfolio.observalabs.link/

## Workbenches & Features

- **Research Verifier Agent (`/projects/research-agent/`):** Multi-round web search, gap synthesis, APA7 report generation, and deterministic + LLM claim-level citation verification running natively on Cloudflare Workers + Vertex AI + Tavily. Includes 4 free Flight-Recorder demo replays plus pass-gated live SSE execution.
- **Collision Lab (`/projects/collision-lab/`):** Interactive LiDAR steering preview and airlock to a full-stack TypeScript + Python/PyTorch robotics simulator.
- **GAN MNIST Latent Synthesizer (`/projects/gan-mnist/`):** A 2.45M-parameter PyTorch generator reconstructed in `Float32Array` tensors (~2ms/pass) for 60fps `slerp` latent-space drift and 2D subspace scrubbing.
- **Mutation Binary Fuzzer (`/projects/binary-fuzzer/`):** Deterministic `XorShift32` binary mutator with speed throttling, single-step inspection, byte heatmaps, and `SIGSEGV` crash reproduction artifacts.
- **Image Steganography & LSB X-Ray (`/projects/steganography/`):** CRC-32 framed UTF-8 encoding inside the 2 least-significant RGB bits with a draggable Bit-Plane Neon X-Ray scanner.
- **Makerspace Cutting-Mat (`/about/`) & OSD Playground (`/playground/`):** Curated, EXIF-sanitized hobby workbench with `2.4×` Optical Loupe, 5-stage BK Dilemma / KEA split-keyboard story deck, WebGL2 flight-grid shader tuner, and opt-in procedural Web Audio synth.

Shareable URL overrides: append `?vtx=bench` (clean/no-motion recruiter view), `?vtx=hdzero` (default crisp digital OSD), or `?vtx=analog` (5.8GHz barrel warp, chroma bleed, and multipath tearing) to any URL.

## Architecture

```mermaid
flowchart TD
    Repo["GitHub: rdougla3/portfolio"] -->|"push main"| Builds["Cloudflare Workers Builds (Astro Static -> dist/)"]
    Builds -->|"deploy"| Worker["Cloudflare Worker: ross-portfolio"]
    Browser["Browser: portfolio.observalabs.link"] --> Worker

    subgraph Cloudflare["Cloudflare Edge"]
        Worker -->|"HTML, WOFF2, WebGL2, Audio, Photos"| Assets["Workers Static Assets"]
        Worker -->|"/api/research/* (SSE + HTMLRewriter)"| Agent["SME Research Agent (Vertex AI + Tavily)"]
        Agent -->|"burst + per-pass & monthly caps"| Guard["Rate Limit + QuotaGuard SQLite DO"]
        Worker -->|"/lab/* and versioned GAN weights"| Tunnel["Cloudflare Tunnel"]
    end

    subgraph Server["Dedicated Local Server"]
        Tunnel --> Gateway["Nginx Gateway"]
        Gateway --> Lab["collision-lab container: Node + PyTorch"]
        Gateway --> Weights["51 MiB GAN Generator Weights"]
    end
```

## Worker Secrets & Recruiter Access Passes

Paid live endpoints (`/api/research/run`) are protected by stateless HMAC-SHA256 signed URL passes (`?pass=...`), Cloudflare's PoP rate limiter (`4 runs / 60s`), and the `QuotaGuard` SQLite Durable Object (per-pass run budget + global monthly circuit breaker).

Configure secrets once on Cloudflare Workers:

```bash
npm run mint-pass -- --gen-secret
npx wrangler secret put ACCESS_SIGNING_SECRET
npx wrangler secret put VERTEX_API_KEY
npx wrangler secret put TAVILY_API_KEY
```

Mint a time-limited, quota-capped recruiter URL locally (no database write required):

```bash
ACCESS_SIGNING_SECRET="<your-secret>" npm run mint-pass -- --label "recruiter-name" --days 30 --quota 25 --vtx hdzero
```

Or provision automated per-application short-link pass minting (`/api/passes/mint`, `/p/:token`, and `/api/passes/events`) for Reactive Apply:

```bash
npm run publish-pass-secrets -- --callback-key "<reactive-apply-api-key>"
```

## Source Structure

| Path | Purpose |
| --- | --- |
| `src/` | Astro pages, persistent FPV HUD shell, WebGL2 shaders, Motion spring primitives, and demo workbenches |
| `public/` | Metadata-sanitized photographs, WebP previews, muted motion loops, and codec scripts |
| `cloudflare/` | TypeScript Worker (`worker.ts`), `QuotaGuard` SQLite Durable Object, HMAC pass verifier, `research-agent` SSE graph, and static `_headers` |
| `scripts/` | `check-photo-metadata.mjs` (EXIF/XMP sanitizer gate) and `mint-access-pass.mjs` |
| `gan-model.json` | Versioned GAN weights URL, byte size, and SHA-256 integrity descriptor |
| `wrangler.json` | Worker, Static Assets, Durable Object, and Rate Limit configuration |
