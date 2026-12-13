#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    'dry-run': { type: 'boolean', default: false },
    'rotate-signing-secret': { type: 'boolean', default: false },
    'rotate-mint-key': { type: 'boolean', default: false },
    'callback-key': { type: 'string', default: '' },
    site: { type: 'string', default: 'https://portfoliov2.observalabs.link' },
  },
});

function getExistingWranglerSecrets(dryRun) {
  if (dryRun) return new Set();
  const result = spawnSync('npx', ['wrangler', 'secret', 'list'], {
    stdio: ['ignore', 'pipe', 'ignore'],
    encoding: 'utf8',
  });
  if (result.status !== 0 || !result.stdout) return new Set();
  try {
    const parsed = JSON.parse(result.stdout);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.map((entry) => entry?.name).filter(Boolean));
  } catch {
    return new Set();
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

const existingSecrets = getExistingWranglerSecrets(values['dry-run']);

const envSigningSecret = (process.env.ACCESS_SIGNING_SECRET || '').trim();
const shouldGenerateSigningSecret =
  values['rotate-signing-secret'] || (!envSigningSecret && !existingSecrets.has('ACCESS_SIGNING_SECRET'));
const signingSecret = envSigningSecret || (shouldGenerateSigningSecret ? randomBytes(32).toString('base64url') : '');

const envMintKey = (process.env.PASS_MINT_API_KEY || '').trim();
const shouldGenerateMintKey =
  values['rotate-mint-key'] || (!envMintKey && !existingSecrets.has('PASS_MINT_API_KEY'));
const mintApiKey = envMintKey || (shouldGenerateMintKey ? randomBytes(32).toString('base64url') : '');

const callbackKey = (values['callback-key'] || process.env.REACTIVE_APPLY_CALLBACK_KEY || '').trim();

if (signingSecret) {
  putWranglerSecret('ACCESS_SIGNING_SECRET', signingSecret, values['dry-run']);
} else {
  console.log(
    'ACCESS_SIGNING_SECRET already exists on this Worker (pass --rotate-signing-secret to generate a new one).',
  );
}

if (mintApiKey) {
  putWranglerSecret('PASS_MINT_API_KEY', mintApiKey, values['dry-run']);
} else {
  console.log(
    'PASS_MINT_API_KEY already exists on this Worker (pass --rotate-mint-key to generate a new one).',
  );
}

if (callbackKey) {
  putWranglerSecret('REACTIVE_APPLY_CALLBACK_KEY', callbackKey, values['dry-run']);
}

const base = values.site.replace(/\/+$/, '');
console.log('\n=== PORTFOLIO PASS MINTER CREDENTIALS ===');
console.log(`Minting API endpoint : ${base}/api/passes/mint`);
if (mintApiKey) {
  console.log(`Minting API key      : ${mintApiKey}`);
} else {
  console.log('Minting API key      : (unchanged — existing Worker secret preserved)');
}
if (signingSecret) {
  console.log(`Signing secret       : ${signingSecret}`);
}
if (!callbackKey && !existingSecrets.has('REACTIVE_APPLY_CALLBACK_KEY')) {
  console.log(
    '\nTo push open/click callbacks back to Reactive Apply, create an API key in Reactive Apply (Settings -> Developer -> API keys) and run:\n' +
      '  npm run publish-pass-secrets -- --callback-key "<reactive-apply-api-key>"',
  );
}
