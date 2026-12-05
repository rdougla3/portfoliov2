#!/usr/bin/env node
import { createHmac, randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    'gen-secret': { type: 'boolean', default: false },
    label: { type: 'string', default: 'recruiter' },
    days: { type: 'string', default: '30' },
    quota: { type: 'string', default: '25' },
    site: { type: 'string', default: 'https://portfolio.observalabs.link' },
    path: { type: 'string', default: '/projects/research-agent/' },
    vtx: { type: 'string', default: '' },
  },
});

if (values['gen-secret']) {
  const secret = randomBytes(32).toString('base64url');
  console.log('Generated 256-bit ACCESS_SIGNING_SECRET:\n');
  console.log(`  ${secret}\n`);
  console.log('Store it in Cloudflare Worker Secrets via:');
  console.log('  npx wrangler secret put ACCESS_SIGNING_SECRET');
  process.exit(0);
}

const secret = (process.env.ACCESS_SIGNING_SECRET || '').trim();
if (secret.length < 16) {
  console.error(
    'Error: Set ACCESS_SIGNING_SECRET in your environment (>=16 chars) before minting a pass.\n' +
      'Need a fresh secret? Run: npm run mint-pass -- --gen-secret',
  );
  process.exit(1);
}

const days = Math.max(1, Math.min(365, Number(values.days) || 30));
const quota = Math.max(1, Math.min(500, Number(values.quota) || 25));
const nowSec = Math.floor(Date.now() / 1000);
const expSec = nowSec + Math.round(days * 86400);
const jti = randomBytes(9).toString('base64url');

const payload = {
  jti,
  sub: values.label,
  iat: nowSec,
  exp: expSec,
  quota,
};

const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
const sigB64 = createHmac('sha256', secret).update(payloadB64).digest('base64url');
const token = `${payloadB64}.${sigB64}`;

const base = values.site.replace(/\/$/, '');
const routePath = values.path.startsWith('/') ? values.path : `/${values.path}`;
const query = new URLSearchParams({ pass: token });
if (values.vtx) query.set('vtx', values.vtx);

console.log('=== MINTED PORTFOLIO ACCESS PASS ===');
console.log(`Label       : ${payload.sub}`);
console.log(`Pass ID     : ${payload.jti}`);
console.log(`Quota       : ${payload.quota} live runs`);
console.log(`Expires     : ${new Date(expSec * 1000).toISOString()} (${days} days)`);
console.log(`\nDirect Workbench URL:\n  ${base}${routePath}?${query.toString()}`);
console.log(`\nHomepage Entry URL (unlocks session across all routes):\n  ${base}/?${query.toString()}`);
