import { constantTimeEqualStrings, mintAccessPassToken, verifyAccessPass } from './access-pass';
import { QuotaGuard } from './quota-guard';
import {
  deriveDeterministicShortToken,
  generateOpaqueShortToken,
  isLikelyAutomatedScanner,
  RecruiterHub,
  SHORT_TOKEN_PATTERN,
} from './recruiter-hub';
import { runResearchGraphStream, type ResearchSseEvent, type WorkerSecretsEnv } from './research-agent';

export { QuotaGuard, RecruiterHub };

type FullWorkerEnv = Env &
  WorkerSecretsEnv & {
    ACCESS_SIGNING_SECRET?: string;
    PASS_MINT_API_KEY?: string;
    REACTIVE_APPLY_CALLBACK_KEY?: string;
    REACTIVE_APPLY_CALLBACK_URL?: string;
    PUBLIC_SITE_URL?: string;
  };

const VALID_VTX_MODES = new Set(['bench', 'hdzero', 'analog']);

function extractPassToken(request: Request, url: URL): string | null {
  const auth = request.headers.get('Authorization') || '';
  if (auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return url.searchParams.get('pass');
}

function extractAdminApiKey(request: Request): string | null {
  const headerKey = request.headers.get('x-api-key');
  if (headerKey && headerKey.trim()) return headerKey.trim();
  const auth = request.headers.get('Authorization') || '';
  if (auth.toLowerCase().startsWith('bearer ')) {
    const token = auth.slice(7).trim();
    if (token) return token;
  }
  return null;
}

async function authorizePassAdminRequest(request: Request, env: FullWorkerEnv): Promise<Response | null> {
  const expected = (env.PASS_MINT_API_KEY || '').trim();
  if (expected.length < 16) {
    return Response.json(
      { error: 'PASS_MINT_API_KEY is not configured on this Portfolio Worker.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  const provided = extractAdminApiKey(request);
  if (!provided) {
    return Response.json(
      { error: 'Missing API key. Send Authorization: Bearer <key> or x-api-key.' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  const ok = await constantTimeEqualStrings(provided, expected);
  if (!ok) {
    return Response.json(
      { error: 'Invalid minting API key.' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  return null;
}

function resolvePublicBaseUrl(url: URL, env: FullWorkerEnv): string {
  const configured = (env.PUBLIC_SITE_URL || '').trim();
  if (configured) {
    try {
      return new URL(configured).origin;
    } catch {
      // Fall back to request origin if misconfigured
    }
  }
  return url.origin;
}

function validateCallbackUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (parsed.username || parsed.password) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

async function forwardCallbackEvent(options: {
  callbackUrl: string | null;
  env: FullWorkerEnv;
  token: string;
  eventType: 'open' | 'click';
  label?: string | null;
  userAgent?: string | null;
  asOrganization?: string | null;
}): Promise<void> {
  const targetUrl = options.callbackUrl || validateCallbackUrl(options.env.REACTIVE_APPLY_CALLBACK_URL);
  const callbackKey = (options.env.REACTIVE_APPLY_CALLBACK_KEY || '').trim();
  if (!targetUrl || !callbackKey) return;

  try {
    const response = await fetch(targetUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': callbackKey,
      },
      body: JSON.stringify({
        token: options.token,
        eventType: options.eventType,
        ...(options.label ? { label: options.label } : {}),
        ...(options.userAgent ? { userAgent: options.userAgent } : {}),
        ...(options.asOrganization ? { asOrganization: options.asOrganization } : {}),
      }),
    });
    if (!response.ok) {
      console.error(
        JSON.stringify({
          event: 'pass_callback_delivery_failed',
          token: options.token,
          status: response.status,
        }),
      );
    }
  } catch (err) {
    console.error(
      JSON.stringify({
        event: 'pass_callback_network_error',
        token: options.token,
        error: err instanceof Error ? err.message : 'Unknown error',
      }),
    );
  }
}

interface MintPassRequestBody {
  token?: string;
  applicationId?: string;
  company?: string;
  role?: string;
  label?: string;
  callbackUrl?: string;
  days?: number;
  quota?: number;
  vtx?: string;
  testOnly?: boolean;
}

async function handlePassMint(request: Request, url: URL, env: FullWorkerEnv): Promise<Response> {
  if (request.method !== 'POST') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 });
  }

  const authFailure = await authorizePassAdminRequest(request, env);
  if (authFailure) return authFailure;

  const signingSecret = (env.ACCESS_SIGNING_SECRET || '').trim();
  if (signingSecret.length < 16) {
    return Response.json(
      { error: 'ACCESS_SIGNING_SECRET is not configured on this Portfolio Worker.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  let body: MintPassRequestBody;
  try {
    body = (await request.json()) as MintPassRequestBody;
  } catch {
    return Response.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const base = resolvePublicBaseUrl(url, env);

  if (body.testOnly) {
    return Response.json(
      {
        ok: true,
        url: `${base}/p/testcheck`,
        displayText: `${base.replace(/^https?:\/\//i, '')}/p/testcheck`,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  let shortToken = typeof body.token === 'string' ? body.token.trim().toLowerCase() : '';
  if (shortToken && !SHORT_TOKEN_PATTERN.test(shortToken)) {
    return Response.json(
      { error: 'token must be 4-24 lowercase alphanumeric characters.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  if (!shortToken) {
    shortToken =
      typeof body.applicationId === 'string' && body.applicationId.trim()
        ? await deriveDeterministicShortToken(signingSecret, body.applicationId.trim(), 8)
        : generateOpaqueShortToken(8);
  }

  const labelParts = [body.company?.trim(), body.role?.trim()].filter(Boolean);
  const label = labelParts.length > 0 ? labelParts.join(' — ') : (body.label || 'Recruiter').trim();
  const vtxMode = typeof body.vtx === 'string' && VALID_VTX_MODES.has(body.vtx) ? body.vtx : null;
  const callbackUrl = validateCallbackUrl(body.callbackUrl);

  const minted = await mintAccessPassToken({
    secret: signingSecret,
    label,
    days: body.days ?? 45,
    quota: body.quota ?? 25,
    jti: shortToken,
  });

  const hubStub = env.RECRUITER_HUB.getByName(`ref:${shortToken}`);
  const stored = await hubStub.getOrCreatePass({
    token: shortToken,
    applicationId: typeof body.applicationId === 'string' ? body.applicationId.trim() || null : null,
    jti: minted.payload.jti,
    label: minted.payload.sub,
    signedPass: minted.token,
    vtxMode,
    callbackUrl,
    expiresAt: minted.payload.exp,
    quota: minted.payload.quota,
  });

  const shortUrl = `${base}/p/${encodeURIComponent(stored.token)}`;
  return Response.json(
    {
      token: stored.token,
      url: shortUrl,
      displayText: shortUrl.replace(/^https?:\/\//i, ''),
      passId: stored.jti,
      label: stored.label,
      quota: stored.quota,
      expiresAt: new Date(stored.expiresAt * 1000).toISOString(),
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

async function handlePassShortRedirect(token: string, url: URL, env: FullWorkerEnv): Promise<Response> {
  const normalized = token.trim().toLowerCase();
  if (!SHORT_TOKEN_PATTERN.test(normalized)) {
    return new Response('Access link not found.', {
      status: 404,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'private, no-store',
        'X-Robots-Tag': 'noindex, nofollow',
      },
    });
  }

  const hubStub = env.RECRUITER_HUB.getByName(`ref:${normalized}`);
  const resolved = await hubStub.resolveShortLink();
  if (!resolved.found) {
    return new Response('Access link not found.', {
      status: 404,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'private, no-store',
        'X-Robots-Tag': 'noindex, nofollow',
      },
    });
  }

  const dest = new URL('/', resolvePublicBaseUrl(url, env));
  if (!resolved.expired) {
    dest.searchParams.set('pass', resolved.signedPass);
  }
  dest.searchParams.set('ref', resolved.token);
  const vtxOverride = url.searchParams.get('vtx') || resolved.vtxMode;
  if (vtxOverride && VALID_VTX_MODES.has(vtxOverride)) {
    dest.searchParams.set('vtx', vtxOverride);
  }

  return new Response(null, {
    status: 302,
    headers: {
      Location: dest.toString(),
      'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });
}

async function handlePassEventBeacon(
  request: Request,
  env: FullWorkerEnv,
  ctx: ExecutionContext,
): Promise<Response> {
  if (request.method !== 'POST') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 });
  }

  let body: { token?: string; eventType?: string; label?: string };
  try {
    body = (await request.json()) as { token?: string; eventType?: string; label?: string };
  } catch {
    return Response.json({ recorded: false }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
  }

  const token = typeof body.token === 'string' ? body.token.trim().toLowerCase() : '';
  const eventType = body.eventType === 'open' || body.eventType === 'click' ? body.eventType : null;
  if (!SHORT_TOKEN_PATTERN.test(token) || !eventType) {
    return Response.json({ recorded: false }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
  }

  const userAgent = request.headers.get('user-agent');
  const cfMeta = (request as Request & { cf?: { asOrganization?: string } }).cf;
  const asOrganization = cfMeta?.asOrganization ?? null;

  if (
    isLikelyAutomatedScanner({
      method: request.method,
      userAgent,
      asOrganization,
    })
  ) {
    return Response.json({ recorded: false }, { status: 202, headers: { 'Cache-Control': 'no-store' } });
  }

  const cleanLabel = typeof body.label === 'string' ? body.label.trim().slice(0, 120) : null;
  const hubStub = env.RECRUITER_HUB.getByName(`ref:${token}`);
  const result = await hubStub.recordEvent({ eventType, label: cleanLabel });

  if (result.recorded) {
    ctx.waitUntil(
      forwardCallbackEvent({
        callbackUrl: result.callbackUrl,
        env,
        token,
        eventType,
        label: cleanLabel,
        userAgent,
        asOrganization,
      }),
    );
  }

  return Response.json(
    { recorded: result.recorded },
    { status: 202, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } },
  );
}

async function handlePassEngagementInspect(request: Request, url: URL, env: FullWorkerEnv): Promise<Response> {
  if (request.method !== 'GET') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 });
  }

  const authFailure = await authorizePassAdminRequest(request, env);
  if (authFailure) return authFailure;

  let token = (url.searchParams.get('token') || '').trim().toLowerCase();
  const appId = (url.searchParams.get('applicationId') || '').trim();
  if (!token && appId && env.ACCESS_SIGNING_SECRET) {
    token = await deriveDeterministicShortToken(env.ACCESS_SIGNING_SECRET.trim(), appId, 8);
  }
  if (!SHORT_TOKEN_PATTERN.test(token)) {
    return Response.json({ error: 'Provide a valid token or applicationId.' }, { status: 400 });
  }

  const hubStub = env.RECRUITER_HUB.getByName(`ref:${token}`);
  const snapshot = await hubStub.inspectEngagement();
  if (!snapshot) {
    return Response.json(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }

  const base = resolvePublicBaseUrl(url, env);
  return Response.json(
    {
      token: snapshot.token,
      url: `${base}/p/${encodeURIComponent(snapshot.token)}`,
      label: snapshot.label,
      openCount: snapshot.openCount,
      clickCount: snapshot.clickCount,
      firstOpenedAt: snapshot.firstOpenedAt ? new Date(snapshot.firstOpenedAt).toISOString() : null,
      lastOpenedAt: snapshot.lastOpenedAt ? new Date(snapshot.lastOpenedAt).toISOString() : null,
      clickedItems: snapshot.clickedItems.map((row) => ({
        itemId: null,
        label: row.label,
        clicks: row.clicks,
      })),
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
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

  if (SHORT_TOKEN_PATTERN.test(check.payload.jti)) {
    const userAgent = request.headers.get('user-agent');
    const cfMeta = (request as Request & { cf?: { asOrganization?: string } }).cf;
    ctx.waitUntil(
      (async () => {
        const hubStub = env.RECRUITER_HUB.getByName(`ref:${check.payload.jti}`);
        const recorded = await hubStub.recordEvent({
          eventType: 'click',
          label: 'Live Research Agent Run',
        });
        if (recorded.recorded) {
          await forwardCallbackEvent({
            callbackUrl: recorded.callbackUrl,
            env,
            token: check.payload.jti,
            eventType: 'click',
            label: 'Live Research Agent Run',
            userAgent,
            asOrganization: cfMeta?.asOrganization ?? null,
          });
        }
      })(),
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

    if (path.startsWith('/p/') && (request.method === 'GET' || request.method === 'HEAD')) {
      const shortCode = decodeURIComponent(path.slice(3).replace(/\/+$/, ''));
      if (shortCode) {
        return handlePassShortRedirect(shortCode, url, env);
      }
    }

    // Recruiter Pass Minting & Telemetry API routes
    if (path === '/api/passes/mint') {
      return handlePassMint(request, url, env);
    }
    if (path === '/api/passes/events') {
      return handlePassEventBeacon(request, env, ctx);
    }
    if (path === '/api/passes/engagement') {
      return handlePassEngagementInspect(request, url, env);
    }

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
