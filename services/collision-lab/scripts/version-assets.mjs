import { createHash } from 'node:crypto';
import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';

const files = (await readdir('dist')).filter((f) => f.endsWith('.js')).sort();
const css = await readFile('public/style.css');
const hash = createHash('sha256').update(css);
for (const file of files) {
  hash.update(await readFile(`dist/${file}`));
}
const version = hash.digest('hex').slice(0, 12);
await mkdir(`dist/${version}`, { recursive: true });
for (const file of files) {
  await copyFile(`dist/${file}`, `dist/${version}/${file}`);
}
await writeFile(`dist/${version}/style.css`, css);

const html = (await readFile('public/index.html', 'utf8'))
  .replace(/\/(?:modules\/[a-f0-9]{12}\/)?style\.css/g, `/modules/${version}/style.css`)
  .replace(/\/modules\/(?:[a-f0-9]{12}\/)?browser\.js/g, `/modules/${version}/browser.js`);
await writeFile('public/index.html', html);
console.log('Versioned Collision Lab assets:', version);
