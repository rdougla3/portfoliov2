import { DurableObject } from 'cloudflare:workers';

export interface QuotaSnapshot {
  allowed: boolean;
  used: number;
  limit: number;
  remaining: number;
}

/**
 * Strongly-consistent SQLite-backed Durable Object instantiated per coordination key
 * (e.g. `pass:<jti>` for individual recruiter pass budgets and `month:<YYYY-MM>` for
 * the global monthly circuit-breaker cap).
 */
export class QuotaGuard extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS quota_counter (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          used INTEGER NOT NULL DEFAULT 0,
          updated_at INTEGER NOT NULL
        );
        INSERT OR IGNORE INTO quota_counter (id, used, updated_at) VALUES (1, 0, 0);
      `);
    });
  }

  async inspectQuota(limit: number): Promise<QuotaSnapshot> {
    const row = this.ctx.storage.sql
      .exec<{ used: number }>('SELECT used FROM quota_counter WHERE id = 1')
      .one();
    const used = row.used;
    const remaining = Math.max(0, limit - used);
    return {
      allowed: remaining > 0,
      used,
      limit,
      remaining,
    };
  }

  async consumeQuota(limit: number): Promise<QuotaSnapshot> {
    const now = Date.now();
    const updated = this.ctx.storage.sql
      .exec<{ used: number }>(
        'UPDATE quota_counter SET used = used + 1, updated_at = ? WHERE id = 1 AND used < ? RETURNING used',
        now,
        limit,
      )
      .toArray();

    if (updated.length > 0) {
      const used = updated[0].used;
      return {
        allowed: true,
        used,
        limit,
        remaining: Math.max(0, limit - used),
      };
    }

    const row = this.ctx.storage.sql
      .exec<{ used: number }>('SELECT used FROM quota_counter WHERE id = 1')
      .one();
    return {
      allowed: false,
      used: row.used,
      limit,
      remaining: 0,
    };
  }
}
