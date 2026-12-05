import { defineConfig } from 'astro/config';
import { cp, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

function portfolioIntegrityIntegration() {
  return {
    name: 'portfolio-integrity',
    hooks: {
      'astro:build:start': async () => {
        const raw = await readFile(new URL('./gan-model.json', import.meta.url), 'utf8');
        const model = JSON.parse(raw);
        if (!/^[a-f0-9]{64}$/.test(model.sha256)) {
          throw new Error('Invalid GAN model SHA-256 in gan-model.json');
        }
        const expectedUrl = `/assets/models/gan-generator-weights-${model.sha256.slice(0, 16)}.json`;
        if (model.backend_url !== expectedUrl) {
          throw new Error(`GAN model backend_url (${model.backend_url}) does not match SHA-256 (${expectedUrl})`);
        }
      },
      'astro:build:done': async ({ dir }) => {
        const dest = fileURLToPath(new URL('_headers', dir));
        await cp(new URL('./cloudflare/headers', import.meta.url), dest);
        console.log('Copied cloudflare/headers -> dist/_headers');
      },
    },
  };
}

export default defineConfig({
  site: 'https://portfolio.observalabs.link',
  output: 'static',
  trailingSlash: 'always',
  integrations: [portfolioIntegrityIntegration()],
  build: {
    format: 'directory',
  },
});
