import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const TEST_SECRET = 'test-signing-secret-with-at-least-32-characters!';

test('publish-pass-secrets --dry-run generates endpoint and API key without network push', () => {
  const res = spawnSync(
    process.execPath,
    ['scripts/publish-pass-secrets.mjs', '--dry-run', '--site', 'https://portfolio.observalabs.link'],
    { encoding: 'utf8' },
  );
  assert.equal(res.status, 0);
  assert.match(res.stdout, /\[dry-run\] Would publish PASS_MINT_API_KEY/);
  assert.match(res.stdout, /Minting API endpoint\s*:\s*https:\/\/portfolio\.observalabs\.link\/api\/passes\/mint/);
});

test('mint-access-pass.mjs token verifies cleanly with cloudflare/access-pass.ts logic', async () => {
  const { mintAccessPassToken, verifyAccessPass, constantTimeEqualStrings } = await import(
    '../cloudflare/access-pass.ts'
  );

  assert.equal(await constantTimeEqualStrings('secret-key-123456', 'secret-key-123456'), true);
  assert.equal(await constantTimeEqualStrings('secret-key-123456', 'secret-key-654321'), false);

  const minted = await mintAccessPassToken({
    secret: TEST_SECRET,
    label: 'Stripe — Staff ML Engineer',
    days: 45,
    quota: 25,
    jti: 'k7m4p9x2',
  });

  assert.equal(minted.payload.jti, 'k7m4p9x2');
  assert.equal(minted.payload.sub, 'Stripe — Staff ML Engineer');
  assert.equal(minted.payload.quota, 25);

  const verified = await verifyAccessPass(minted.token, TEST_SECRET);
  assert.equal(verified.valid, true);
  if (verified.valid) {
    assert.equal(verified.payload.jti, 'k7m4p9x2');
    assert.equal(verified.payload.sub, 'Stripe — Staff ML Engineer');
  }

  const wrongSecret = await verifyAccessPass(minted.token, 'wrong-signing-secret-with-32-chars!!');
  assert.equal(wrongSecret.valid, false);
});
