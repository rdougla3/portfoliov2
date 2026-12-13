import { DurableObject } from 'cloudflare:workers';

const REF_ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz';
export const SHORT_TOKEN_PATTERN = /^[a-z0-9]{4,24}$/;

const BOT_UA_PATTERN =
  /bot|crawler|spider|preview|unfurl|slackbot|linkedinbot|discordbot|whatsapp|proofpoint|mimecast|safelinks|headlesschrome|curl|wget|python-requests/i;

export function isLikelyAutomatedScanner(options: {
  method: string;
  userAgent: string | null | undefined;
  asOrganization?: string | null;
}): boolean {
  if (options.method.toUpperCase() === 'HEAD') return true;
  const ua = options.userAgent?.trim() ?? '';
  if (!ua || BOT_UA_PATTERN.test(ua)) return true;
  const org = options.asOrganization?.toLowerCase() ?? '';
  if (org.includes('proofpoint') || org.includes('mimecast') || org.includes('zscaler')) return true;
  return false;
}

export function generateOpaqueShortToken(length = 8): string {
  const random = new Uint8Array(length);
  crypto.getRandomValues(random);
  let out = '';
  for (const byte of random) {
    out += REF_ALPHABET[byte % REF_ALPHABET.length];
  }
  return out;
}

export async function deriveDeterministicShortToken(secret: string, seed: string, length = 8): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(`short-token:${seed}`)));
  let out = '';
  for (let i = 0; i < length; i++) {
    out += REF_ALPHABET[mac[i] % REF_ALPHABET.length];
  }
  return out;
}

export interface StoredRecruiterPass {
  token: string;
  applicationId: string | null;
  jti: string;
  label: string;
  signedPass: string;
  vtxMode: string | null;
  callbackUrl: string | null;
  expiresAt: number;
  quota: number;
  openCount: number;
  clickCount: number;
  firstOpenedAt: number | null;
  lastOpenedAt: number | null;
  createdAt: number;
}

export interface MintRecruiterPassRecordInput {
  token: string;
  applicationId?: string | null;
  jti: string;
  label: string;
  signedPass: string;
  vtxMode?: string | null;
  callbackUrl?: string | null;
  expiresAt: number;
  quota: number;
}

export type ResolveShortLinkResult =
  | { found: false }
  | {
      found: true;
      expired: boolean;
      token: string;
      jti: string;
      label: string;
      signedPass: string;
      vtxMode: string | null;
    };

export interface RecordPassEventResult {
  recorded: boolean;
  isFirstOpen: boolean;
  callbackUrl: string | null;
  token: string | null;
}

interface PassRecordRow {
  [key: string]: SqlStorageValue;
  token: string;
  application_id: string | null;
  jti: string;
  label: string;
  signed_pass: string;
  vtx_mode: string | null;
  callback_url: string | null;
  expires_at: number;
  quota: number;
  open_count: number;
  click_count: number;
  first_opened_at: number | null;
  last_opened_at: number | null;
  created_at: number;
}

function rowToStoredPass(row: PassRecordRow): StoredRecruiterPass {
  return {
    token: row.token,
    applicationId: row.application_id,
    jti: row.jti,
    label: row.label,
    signedPass: row.signed_pass,
    vtxMode: row.vtx_mode,
    callbackUrl: row.callback_url,
    expiresAt: row.expires_at,
    quota: row.quota,
    openCount: row.open_count,
    clickCount: row.click_count,
    firstOpenedAt: row.first_opened_at,
    lastOpenedAt: row.last_opened_at,
    createdAt: row.created_at,
  };
}

/**
 * Per-token SQLite Durable Object (`RECRUITER_HUB.getByName("ref:<token>")`) storing
 * the minted recruiter HMAC pass, short-link target configuration, callback webhook URL,
 * and bot-filtered open/click engagement counters.
 */
export class RecruiterHub extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS pass_record (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          token TEXT NOT NULL,
          application_id TEXT,
          jti TEXT NOT NULL,
          label TEXT NOT NULL,
          signed_pass TEXT NOT NULL,
          vtx_mode TEXT,
          callback_url TEXT,
          expires_at INTEGER NOT NULL,
          quota INTEGER NOT NULL,
          open_count INTEGER NOT NULL DEFAULT 0,
          click_count INTEGER NOT NULL DEFAULT 0,
          first_opened_at INTEGER,
          last_opened_at INTEGER,
          created_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS pass_events (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          event_type TEXT NOT NULL,
          label TEXT,
          created_at INTEGER NOT NULL
        );
      `);
    });
  }

  async getOrCreatePass(input: MintRecruiterPassRecordInput): Promise<StoredRecruiterPass> {
    const existing = this.ctx.storage.sql
      .exec<PassRecordRow>('SELECT * FROM pass_record WHERE id = 1')
      .toArray();

    if (existing.length > 0) {
      const current = existing[0];
      if (input.callbackUrl && input.callbackUrl !== current.callback_url) {
        this.ctx.storage.sql.exec(
          'UPDATE pass_record SET callback_url = ? WHERE id = 1',
          input.callbackUrl,
        );
        current.callback_url = input.callbackUrl;
      }
      return rowToStoredPass(current);
    }

    const nowMs = Date.now();
    this.ctx.storage.sql.exec(
      `INSERT INTO pass_record (
        id, token, application_id, jti, label, signed_pass, vtx_mode, callback_url,
        expires_at, quota, open_count, click_count, first_opened_at, last_opened_at, created_at
      ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, NULL, NULL, ?)`,
      input.token,
      input.applicationId ?? null,
      input.jti,
      input.label,
      input.signedPass,
      input.vtxMode ?? null,
      input.callbackUrl ?? null,
      input.expiresAt,
      input.quota,
      nowMs,
    );

    const inserted = this.ctx.storage.sql
      .exec<PassRecordRow>('SELECT * FROM pass_record WHERE id = 1')
      .one();
    return rowToStoredPass(inserted);
  }

  async resolveShortLink(): Promise<ResolveShortLinkResult> {
    const rows = this.ctx.storage.sql
      .exec<PassRecordRow>('SELECT * FROM pass_record WHERE id = 1')
      .toArray();
    if (rows.length === 0) return { found: false };
    const row = rows[0];
    const nowSec = Math.floor(Date.now() / 1000);
    return {
      found: true,
      expired: nowSec >= row.expires_at,
      token: row.token,
      jti: row.jti,
      label: row.label,
      signedPass: row.signed_pass,
      vtxMode: row.vtx_mode,
    };
  }

  async recordEvent(input: {
    eventType: 'open' | 'click';
    label?: string | null;
  }): Promise<RecordPassEventResult> {
    const rows = this.ctx.storage.sql
      .exec<PassRecordRow>('SELECT * FROM pass_record WHERE id = 1')
      .toArray();
    if (rows.length === 0) {
      return { recorded: false, isFirstOpen: false, callbackUrl: null, token: null };
    }
    const current = rows[0];
    const nowMs = Date.now();
    const isFirstOpen = input.eventType === 'open' && current.first_opened_at === null;
    const cleanLabel = input.label?.trim().slice(0, 120) || null;

    if (input.eventType === 'open') {
      this.ctx.storage.sql.exec(
        `UPDATE pass_record
         SET open_count = open_count + 1,
             first_opened_at = COALESCE(first_opened_at, ?),
             last_opened_at = ?
         WHERE id = 1`,
        nowMs,
        nowMs,
      );
    } else {
      this.ctx.storage.sql.exec(
        `UPDATE pass_record
         SET click_count = click_count + 1,
             first_opened_at = COALESCE(first_opened_at, ?),
             last_opened_at = ?
         WHERE id = 1`,
        nowMs,
        nowMs,
      );
    }

    this.ctx.storage.sql.exec(
      'INSERT INTO pass_events (event_type, label, created_at) VALUES (?, ?, ?)',
      input.eventType,
      cleanLabel,
      nowMs,
    );

    return {
      recorded: true,
      isFirstOpen,
      callbackUrl: current.callback_url,
      token: current.token,
    };
  }

  async inspectEngagement(): Promise<
    | (StoredRecruiterPass & {
        clickedItems: Array<{ label: string; clicks: number }>;
      })
    | null
  > {
    const rows = this.ctx.storage.sql
      .exec<PassRecordRow>('SELECT * FROM pass_record WHERE id = 1')
      .toArray();
    if (rows.length === 0) return null;

    const clicks = this.ctx.storage.sql
      .exec<{ label: string; clicks: number }>(
        `SELECT COALESCE(label, 'Portfolio navigation') AS label, COUNT(*) AS clicks
         FROM pass_events
         WHERE event_type = 'click'
         GROUP BY COALESCE(label, 'Portfolio navigation')
         ORDER BY clicks DESC`,
      )
      .toArray();

    return {
      ...rowToStoredPass(rows[0]),
      clickedItems: clicks,
    };
  }
}
