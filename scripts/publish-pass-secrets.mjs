#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    'dry-run': { type: 'boolean', default: false },
    'rotate-signing-secret': { type: 'boolean', default: false },
    'callback-key': { type: 'string', default: '' },
    site: { type: 'string', default: 'https://portfoliov2.observalabs.link' },
  },
});

function hasExistingWranglerSecret(name, dryRun) {
  if (dryRun) return false;
  const result = spawnSync('npx', ['wrangler', 'secret', 'list'], {
    stdio: ['ignore', 'pipe', 'ignore'],
    encoding: 'utf8',
  });
  if (result.status !== 0 || !result.stdout) return false;
  try {
    const parsed = JSON.parse(result.stdout);
    return Array.isArray(parsed) && parsed.some((entry) => entry && entry.name === name);
  } catch {
    return false;
  }
}

function putWranglerSecret(name, secretValue, dryRun) {
  if (dryRun) {
    console.log(`[dry-run] Would publish ${name} (${secretValue.length} chars) to Cloudflare Worker Secrets.`);
    return;
  }
  const result = spawnSync('npx', ['wrangler', 'secret', 'put', name], {
    input: `${secretValue}\n`,
    stdio: ['pipe', 'inherit', 'inherit'],
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    console.error(`Failed to publish ${name} via wrangler secret put (exit ${result.status ?? 1}).`);
    process.exit(result.status ?? 1);
  }
}

const mintApiKey = (process.env.PASS_MINT_API_KEY || '').trim() || randomBytes(32).toString('base64url');
const envSigningSecret = (process.env.ACCESS_SIGNING_SECRET || '').trim();
const shouldGenerateSigningSecret =
  values['rotate-signing-secret'] ||
  (!envSigningSecret && !hasExistingWranglerSecret('ACCESS_SIGNING_SECRET', values['dry-run']));
const signingSecret = envSigningSecret || (shouldGenerateSigningSecret ? randomBytes(32).toString('base64url') : '');
const callbackKey = (values['callback-key'] || process.env.REACTIVE_APPLY_CALLBACK_KEY || '').trim();

if (signingSecret) {
  putWranglerSecret('ACCESS_SIGNING_SECRET', signingSecret, values['dry-run']);
} else {
  console.log(
    'Note: ACCESS_SIGNING_SECRET already exists on this Worker (pass --rotate-signing-secret to generate & publish a new one).',
  );
}

putWranglerSecret('PASS_MINT_API_KEY', mintApiKey, values['dry-run']);

if (callbackKey) {
  putWranglerSecret('REACTIVE_APPLY_CALLBACK_KEY', callbackKey, values['dry-run']);
}

const base = values.site.replace(/\/+$/, '');
console.log('\n=== PORTFOLIO PASS MINTER CREDENTIALS ===');
console.log(`Minting API endpoint : ${base}/api/passes/mint`);
console.log(`Minting API key      : ${mintApiKey}`);
if (signingSecret) {
  console.log(`Signing secret       : ${signingSecret}`);
}
if (!callbackKey) {
  console.log(
    '\nTo push open/click callbacks back to Reactive Apply, create an API key in Reactive Apply (Settings -> Developer -> API keys) and run:\n' +
      '  npm run publish-pass-secrets -- --callback-key "<reactive-apply-api-key>"',
  );
}
