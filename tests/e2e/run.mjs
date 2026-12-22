// Runs the end-to-end groups in parallel processes. usage: node tests/e2e/run.mjs [group...]
import { spawn } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const dir = path.dirname(fileURLToPath(import.meta.url));
const wanted = process.argv.slice(2);
const groups = readdirSync(dir).filter((f) => f.endsWith('.e2e.cjs')).filter((f) => !wanted.length || wanted.some((w) => f.startsWith(w)));
const LIMIT = 4;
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
      if (code) failed++;
      console.log(`\n== ${f} ${code ? 'FAILED' : 'ok'}\n${out.trim()}`);
      resolve();
    });
  });
  await next();
};
await Promise.all(Array.from({ length: LIMIT }, next));
process.exit(failed ? 1 : 0);
