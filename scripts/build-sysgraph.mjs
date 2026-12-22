// Run after building the sibling SysGraph checkout. Commit public/sysgraph with
// the page so ordinary Astro builds don't need the extension toolchain.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const portfolio = fileURLToPath(new URL('../', import.meta.url));
const sysgraph = resolve(process.argv[2] ?? join(portfolio, '../sysgraph'));
const output = join(portfolio, 'public/sysgraph');
const staging = mkdtempSync(join(tmpdir(), 'graph-'));
const snapshots = new Map();

try {
  for (const [name, repo, title] of [
    ['portfolio', portfolio, 'Portfolio'],
    ['sysgraph', sysgraph, 'SysGraph'],
  ]) {
    // Only scan tracked source, excluding the generated viewer itself.
    const root = join(staging, name);
    const files = execFileSync('git', ['ls-files', '-z'], { cwd: repo, encoding: 'utf8' });
    for (const file of files.split('\0')) {
      if (!file || file.startsWith('public/sysgraph/')) continue;
      const dest = join(root, file);
      mkdirSync(dirname(dest), { recursive: true });
      copyFileSync(join(repo, file), dest);
    }
    const raw = execFileSync(process.execPath, [
      join(sysgraph, 'packages/engine/dist/cli.js'), 'dump', root, '--diff', 'off',
    ], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    const graph = JSON.parse(raw);
    graph.systemName = title;
    graph.workspaceRoots = [];
    graph.positions = {};
    for (const node of graph.nodes) {
      delete node.sourceLocation;
      node.metadata = {};
    }
    for (const edge of graph.edges) edge.metadata = {};
    const data = JSON.stringify(graph);
    if (!graph.nodes.length || data.includes(staging)) throw new Error('Invalid graph: ' + name);
    snapshots.set(name, data);
  }
  execFileSync('npm', ['run', 'build', '--', '--mode', 'snapshot', '--outDir', output, '--emptyOutDir'],
    { cwd: join(sysgraph, 'packages/ui'), stdio: 'inherit' });
  for (const [name, data] of snapshots) writeFileSync(join(output, name + '.json'), data);
  copyFileSync(join(sysgraph, 'LICENSE'), join(output, 'LICENSE.txt'));
} finally {
  rmSync(staging, { recursive: true, force: true });
}
