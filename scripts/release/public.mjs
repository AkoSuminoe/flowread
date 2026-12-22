import { createWriteStream, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import pkg from '../../package.json' with { type: 'json' };
import { assets, names, verify, version } from './manifest.mjs';

const { owner, repo } = pkg.flowread.feed;
export const repository = owner + '/' + repo;
const releases = 'https://github.com/' + repository + '/releases';
const tag = 'v' + version;
const base = releases + '/download/' + tag + '/';

async function download(dir, name) {
  for (let attempt = 1; attempt <= 5; attempt++) {
    const response = await fetch(base + name, { signal: AbortSignal.timeout(180000) });
    if (response.ok) return pipeline(response.body, createWriteStream(join(dir, name)));
    await response.body?.cancel();
    if (response.status !== 404 || attempt === 5) throw new Error(name + ' returned HTTP ' + response.status);
    await delay(5000);
  }
}

export async function verifyPublic() {
  const dir = mkdtempSync(join(tmpdir(), 'flowread-'));
  try {
    for (const name of assets) await download(dir, name);
    await verify(dir);
    console.log([releases + '/tag/' + tag, base + names.setup, base + names.portable].join('\n'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await verifyPublic();
