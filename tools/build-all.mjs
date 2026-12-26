// Builds every bundle in tools/bundles.json, one at a time, and writes models/index.json.
// Usage: node tools/build-all.mjs [id ...]
// TRACT_SOURCES names the folder of .tck files. LOCK names a wrapper script run around each item.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sources = process.env.TRACT_SOURCES ?? join(homedir(), 'Desktop/Research/Tract Visualization');
const lock = process.env.LOCK;
const { bundles } = JSON.parse(readFileSync(join(root, 'tools/bundles.json'), 'utf8'));
const only = process.argv.slice(2);
const indexPath = join(root, 'models/index.json');
const index = existsSync(indexPath) ? JSON.parse(readFileSync(indexPath, 'utf8')) : {};
mkdirSync(join(root, 'models'), { recursive: true });

for (const b of bundles) {
  if (only.length && !only.includes(b.id)) continue;
  const cmd = [process.execPath, join(root, 'tools/build-bundle.mjs'), join(sources, b.source), join(root, `models/${b.id}.fib`)];
  if (b.maxLines) cmd.push('--max-lines', String(b.maxLines));
  if (b.shift) cmd.push('--shift', b.shift);
  const run = lock ? spawnSync('bash', [lock, ...cmd], { encoding: 'utf8' }) : spawnSync(cmd[0], cmd.slice(1), { encoding: 'utf8' });
  if (run.status !== 0) {
    console.error(`${b.id}: failed\n${run.stderr}`);
    process.exit(1);
  }
  const line = run.stdout.trim().split('\n').pop();
  const { file, ...stats } = JSON.parse(line);
  index[b.id] = stats;
  writeFileSync(indexPath, `${JSON.stringify(index, null, 1)}\n`);
  console.log(`${b.id}\t${stats.lines}/${stats.sourceLines} lines\t${stats.points} points\t${stats.bytes} bytes`);
}
