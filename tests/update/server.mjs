// Serves releases with GitHub's URL layout on 127.0.0.1 and records every request.
import { createReadStream, statSync } from 'node:fs';
import http from 'node:http';
import { Transform } from 'node:stream';
import { APP } from './build.mjs';

export async function serve() {
  const state = { releases: [], log: [], rate: 0 };
  const beta = (v) => v.includes('-');
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    state.log.push(`${req.method} ${url.pathname}${req.headers.range ? ` ${req.headers.range}` : ''}`);
    const none = () => { res.writeHead(404); res.end('Not found'); };
    if (url.pathname === '/api/releases') {
      res.setHeader('content-type', 'application/json');
      return res.end(JSON.stringify(state.releases.map((r) => ({ tag_name: `v${r.version}`, draft: false, prerelease: beta(r.version) }))));
    }
    const m = /^\/releases\/(?:latest\/download|download\/v([^/]+))\/([^/]+)$/.exec(url.pathname);
    const r = m && (m[1] ? state.releases.find((x) => x.version === m[1]) : state.releases.findLast((x) => !beta(x.version)));
    if (!r) return none();
    if (m[2] === 'update.json') return res.end(r.envelope);
    const file = r.files[m[2]];
    if (!file) return none();
    const { size } = statSync(file);
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
    const start = range ? Number(range[1]) : 0, end = range?.[2] ? Number(range[2]) : size - 1;
    res.writeHead(range ? 206 : 200, { 'content-length': end - start + 1, 'accept-ranges': 'bytes', etag: `"${r.version}"`, ...(range && { 'content-range': `bytes ${start}-${end}/${size}` }) });
    let at = start;
    const damage = new Transform({ transform(chunk, _e, done) {
      const target = Math.floor(size / 2) - at;
      if (r.corrupt && target >= 0 && target < chunk.length) { chunk = Buffer.from(chunk); chunk[target] ^= 0xff; }
      at += chunk.length;
      if (state.rate) setTimeout(() => done(null, chunk), (chunk.length / state.rate) * 1000); else done(null, chunk);
    } });
    createReadStream(file, { start, end }).pipe(damage).pipe(res).on('error', () => {});
    res.on('close', () => damage.destroy());
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(APP.port, '127.0.0.1', resolve); });
  return { ...state, state, count: (part) => state.log.filter((l) => l.includes(part)).length, stop: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }), again: () => new Promise((r) => server.listen(APP.port, '127.0.0.1', r)) };
}
