import { createWriteStream, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { setTimeout as delay } from 'node:timers/promises';
import pkg from '../../package.json' with { type: 'json' };
import { assets, names, verify, version } from './manifest.mjs';

const { owner, repo } = pkg.flowread.feed;
export const repository = owner + '/' + repo;
const releases = 'https://github.com/' + repository + '/releases';
const tag = 'v' + version, beta = version.includes('-');
const base = releases + '/download/' + tag + '/';

async function download(dir, name, from = base, as = name) {
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      const response = await fetch(from + name, { signal: AbortSignal.timeout(180000) });
      if (response.ok) return await pipeline(response.body, createWriteStream(join(dir, as)));
      await response.body?.cancel();
      if (response.status === 404 && attempt === 5 && as !== name) return;
      throw new Error(name + ' returned HTTP ' + response.status);
    } catch (error) { if (attempt === 5) throw error; }
    await delay(5000);
  }
}

export async function verifyPublic() {
  const dir = mkdtempSync(join(tmpdir(), 'flowread-'));
  try {
    for (const name of assets) await download(dir, name);
    await verify(dir);
    // Installed apps on the stable channel read this address. A beta must never be there.
    await download(dir, 'update.json', releases + '/latest/download/', 'latest.json');
    const latest = join(dir, 'latest.json');
    const listed = existsSync(latest) && readFileSync(latest).equals(readFileSync(join(dir, 'update.json')));
    if (listed === beta) throw new Error('The latest release is wrong.');
    console.log([releases + '/tag/' + tag, base + names.setup, base + names.portable].join('\n'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (import.meta.main) await verifyPublic();
