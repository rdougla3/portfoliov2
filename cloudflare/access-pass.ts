export interface AccessPassPayload {
  /** Unique pass identifier used for per-pass quota tracking */
  jti: string;
  /** Human-readable recipient/campaign label (e.g., "recruiter-jan") */
  sub: string;
  /** Issued-at Unix timestamp (seconds) */
  iat: number;
  /** Expiration Unix timestamp (seconds) */
  exp: number;
  /** Max live expensive runs permitted for this pass */
  quota: number;
}

export type VerifyPassResult =
  | { valid: true; payload: AccessPassPayload }
  | { valid: false; reason: string };

function base64UrlToBytes(b64url: string): Uint8Array | null {
  try {
    const padded = b64url.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64url.length + 3) % 4);
    const bin = atob(padded);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function computeHmacBase64Url(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return bytesToBase64Url(new Uint8Array(sig));
}

async function constantTimeEqualStrings(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a)),
    crypto.subtle.digest('SHA-256', enc.encode(b)),
  ]);
  return crypto.subtle.timingSafeEqual(hashA, hashB);
}

export async function verifyAccessPass(token: string | null | undefined, secret: string | undefined): Promise<VerifyPassResult> {
  if (!secret || secret.trim().length < 16) {
    return { valid: false, reason: 'Live access signing secret is not configured on this Worker.' };
  }
  if (!token || typeof token !== 'string') {
    return { valid: false, reason: 'Access pass required for live execution.' };
  }

  const trimmed = token.trim();
  const dotIdx = trimmed.indexOf('.');
  if (dotIdx <= 0 || dotIdx === trimmed.length - 1 || trimmed.indexOf('.', dotIdx + 1) !== -1) {
    return { valid: false, reason: 'Malformed access pass format.' };
  }

  const payloadB64 = trimmed.slice(0, dotIdx);
  const providedSig = trimmed.slice(dotIdx + 1);

  const expectedSig = await computeHmacBase64Url(secret.trim(), payloadB64);
  const sigMatch = await constantTimeEqualStrings(providedSig, expectedSig);
  if (!sigMatch) {
    return { valid: false, reason: 'Invalid access pass signature.' };
  }

  const payloadBytes = base64UrlToBytes(payloadB64);
  if (!payloadBytes) {
    return { valid: false, reason: 'Unable to decode access pass payload.' };
  }

  let parsed: Partial<AccessPassPayload>;
  try {
    parsed = JSON.parse(new TextDecoder().decode(payloadBytes)) as Partial<AccessPassPayload>;
  } catch {
    return { valid: false, reason: 'Invalid access pass JSON.' };
  }

  if (
    typeof parsed.jti !== 'string' ||
    !parsed.jti ||
    typeof parsed.sub !== 'string' ||
    typeof parsed.exp !== 'number' ||
    typeof parsed.quota !== 'number'
  ) {
    return { valid: false, reason: 'Incomplete access pass claims.' };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (nowSec >= parsed.exp) {
    return { valid: false, reason: 'This access pass has expired.' };
  }

  const quota = Math.max(1, Math.min(500, Math.floor(parsed.quota)));
  return {
    valid: true,
    payload: {
      jti: parsed.jti,
      sub: parsed.sub,
      iat: typeof parsed.iat === 'number' ? parsed.iat : nowSec,
      exp: parsed.exp,
      quota,
    },
  };
}
