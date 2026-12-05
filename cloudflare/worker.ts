import { verifyAccessPass } from './access-pass';
import { QuotaGuard } from './quota-guard';
import { runResearchGraphStream, type ResearchSseEvent, type WorkerSecretsEnv } from './research-agent';

export { QuotaGuard };

type FullWorkerEnv = Env &
  WorkerSecretsEnv & {
    ACCESS_SIGNING_SECRET?: string;
  };

function extractPassToken(request: Request, url: URL): string | null {
  const auth = request.headers.get('Authorization') || '';
  if (auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return url.searchParams.get('pass');
}

function currentYearMonth(): string {
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
}

async function handleResearchStatus(request: Request, url: URL, env: FullWorkerEnv): Promise<Response> {
  const token = extractPassToken(request, url);
  const check = await verifyAccessPass(token, env.ACCESS_SIGNING_SECRET);
  if (!check.valid) {
    return Response.json(
      { authorized: false, reason: check.reason },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const globalLimit = Math.max(10, parseInt(env.GLOBAL_MONTHLY_RESEARCH_LIMIT || '150', 10) || 150);
  const passStub = env.QUOTA_GUARD.getByName(`pass:${check.payload.jti}`);
  const monthStub = env.QUOTA_GUARD.getByName(`month:${currentYearMonth()}`);

  const [passSnap, monthSnap] = await Promise.all([
    passStub.inspectQuota(check.payload.quota),
    monthStub.inspectQuota(globalLimit),
  ]);

  return Response.json(
    {
      authorized: passSnap.allowed && monthSnap.allowed,
      label: check.payload.sub,
      expiresAt: check.payload.exp,
      passQuota: passSnap,
      globalExhausted: !monthSnap.allowed,
      reason: !monthSnap.allowed
        ? 'Monthly global demo budget reached.'
        : !passSnap.allowed
          ? 'This access pass has used all of its allocated live runs.'
          : 'Live Vertex AI + Tavily uplink authorized.',
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

async function handleResearchRun(request: Request, url: URL, env: FullWorkerEnv, ctx: ExecutionContext): Promise<Response> {
  if (request.method !== 'POST') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 });
  }

  const token = extractPassToken(request, url);
  const check = await verifyAccessPass(token, env.ACCESS_SIGNING_SECRET);
  if (!check.valid) {
    return Response.json({ error: check.reason }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
  }

  // Layer 1: Edge PoP burst rate limit (max 4 live runs / 60s per pass)
  const burst = await env.RESEARCH_RATE_LIMITER.limit({ key: `pass:${check.payload.jti}` });
  if (!burst.success) {
    return Response.json(
      { error: 'Rate limit exceeded — please wait 60 seconds before launching another live research run.' },
      { status: 429, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  let body: { query?: string };
  try {
    body = (await request.json()) as { query?: string };
  } catch {
    return Response.json({ error: 'Invalid JSON request body' }, { status: 400 });
  }

  const userQuery = (body.query || '').trim();
  if (userQuery.length < 6 || userQuery.length > 500) {
    return Response.json(
      { error: 'Research question must be between 6 and 500 characters.' },
      { status: 400 },
    );
  }

  // Layer 2 & 3: Global Monthly Circuit Breaker + Per-Pass Hard Quota (SQLite Durable Object)
  const globalLimit = Math.max(10, parseInt(env.GLOBAL_MONTHLY_RESEARCH_LIMIT || '150', 10) || 150);
  const monthStub = env.QUOTA_GUARD.getByName(`month:${currentYearMonth()}`);
  const monthConsumed = await monthStub.consumeQuota(globalLimit);
  if (!monthConsumed.allowed) {
    return Response.json(
      { error: 'Monthly global portfolio API budget reached. Replay pre-recorded demo traces instead.' },
      { status: 429, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const passStub = env.QUOTA_GUARD.getByName(`pass:${check.payload.jti}`);
  const passConsumed = await passStub.consumeQuota(check.payload.quota);
  if (!passConsumed.allowed) {
    return Response.json(
      { error: `Access pass quota exhausted (${check.payload.quota}/${check.payload.quota} runs used).` },
      { status: 429, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  // Stream live Server-Sent Events (SSE) as each LangGraph node executes
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const writer = writable.getWriter();
  const encoder = new TextEncoder();

  const emit = async (event: ResearchSseEvent) => {
    await writer.write(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
  };

  ctx.waitUntil(
    (async () => {
      try {
        await runResearchGraphStream(userQuery, env, emit);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unexpected research execution error';
        console.error(JSON.stringify({ event: 'research_run_error', pass: check.payload.jti, error: message }));
        await emit({ type: 'run_error', message }).catch(() => {});
      } finally {
        await writer.close().catch(() => {});
      }
    })(),
  );

  return new Response(readable, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Accel-Buffering': 'no',
      'X-Pass-Remaining': String(passConsumed.remaining),
    },
  });
}

// Deployed on a zone Route over the existing Tunnel DNS record.
// fetch(request) reaches that origin for Collision Lab & GAN weights; do not use global_fetch_strictly_public.
export default {
  async fetch(request: Request, env: FullWorkerEnv, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;

    // Worker-native Research Agent API routes (handled directly on Cloudflare Workers)
    if (path === '/api/research/status') {
      return handleResearchStatus(request, url, env);
    }
    if (path === '/api/research/run') {
      return handleResearchRun(request, url, env, ctx);
    }

    // Existing Cloudflare Tunnel backend routes (Collision Lab & 51 MiB versioned GAN weights)
    const lab =
      path === '/lab' ||
      path.startsWith('/lab/') ||
      path.startsWith('/api/') ||
      path.startsWith('/modules/') ||
      path === '/style.css';
    const weights = /^\/assets\/models\/gan-generator-weights(?:-[a-f0-9]{16})?\.json$/.test(path);

    if (lab || weights) {
      try {
        const versioned = /-[a-f0-9]{16}\.json$/.test(path);
        const upstream = await fetch(
          request,
          weights && versioned && request.method === 'GET'
            ? { cf: { cacheEverything: true, cacheTtlByStatus: { '200-299': 31536000, '300-599': 0 } } }
            : { cf: { cacheTtl: 0 } },
        );
        const response = new Response(upstream.body, upstream);
        response.headers.set('X-Hosting-Source', 'portfolio-backend');
        if (lab || !upstream.ok) response.headers.set('Cache-Control', 'no-store');
        return response;
      } catch {
        return new Response(
          path.startsWith('/api/')
            ? JSON.stringify({ error: 'The lab is temporarily unavailable. Please try again later.' })
            : 'This resource is temporarily unavailable. Please try again later.',
          {
            status: 503,
            headers: {
              'Content-Type': path.startsWith('/api/') ? 'application/json' : 'text/plain; charset=utf-8',
              'Cache-Control': 'no-store',
            },
          },
        );
      }
    }

    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<FullWorkerEnv>;
