// Runs the end-to-end groups in parallel processes. usage: node tests/e2e/run.mjs [group...]
import { spawn, spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const dir = path.dirname(fileURLToPath(import.meta.url));
const wanted = process.argv.slice(2);
const groups = readdirSync(dir).filter((f) => f.endsWith('.e2e.cjs')).filter((f) => !wanted.length || wanted.some((w) => f.startsWith(w)));
const alone = groups.filter((f) => f.startsWith('wheel')).map((f) => groups.splice(groups.indexOf(f), 1)[0]);
const LIMIT = 2; // groups; each group runs three apps at once
// Fail at once on a file that cannot load instead of waiting for every launch to time out.
const root = path.join(dir, '..', '..');
const sources = ['main.js', 'preload.js', ...['main', 'renderer', 'stt'].flatMap((d) => readdirSync(path.join(root, d)).filter((f) => /\.m?js$/.test(f)).map((f) => path.join(d, f)))];
for (const f of sources) {
  const r = spawnSync(process.execPath, ['--check', path.join(root, f)], { encoding: 'utf8' });
  if (r.status) { console.log(`${f} does not parse\n${r.stderr}`); process.exit(1); }
}
let failed = 0;
const next = async () => {
  const f = groups.shift();
  if (!f) return;
  await new Promise((resolve) => {
    let out = '';
    const p = spawn(process.execPath, [path.join(dir, f)], { stdio: ['ignore', 'pipe', 'pipe'] });
    const timer = setTimeout(() => { out += '\nTIMEOUT after 55 s'; p.kill(); }, 55000);
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('close', (code) => {
      clearTimeout(timer);
      const bad = code !== 0; // null means killed by the timeout
      if (bad) failed++;
      console.log(`\n== ${f} ${bad ? 'FAILED' : 'ok'}\n${out.trim()}`);
      resolve();
    });
  });
  await next();
};
await Promise.all(Array.from({ length: LIMIT }, next));
// These use the real pointer and keys, so no other test window may be in the way.
groups.push(...alone);
while (groups.length) await next();
process.exit(failed ? 1 : 0);
