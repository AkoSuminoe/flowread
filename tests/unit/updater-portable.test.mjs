import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { once } from 'node:events';
import { downloadPortable } from '../../main/updater/portable-download.js';
import { bytes, release, fixture } from './helpers/updater.mjs';

async function setup(t, handler) {
  const dir = fixture(t);
  const server = http.createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  const exe = path.join(dir, 'FlowRead.exe');
  fs.writeFileSync(exe, 'running');
  const info = release().manifest.files.portable;
  const file = path.join(dir, info.name);
  const part = file + '.part';
  const url = 'http://127.0.0.1:' + server.address().port + '/portable.exe';
  let verified = false;
  return {
    exe, file, part,
    resume() {
      fs.writeFileSync(part, bytes.subarray(0, 5));
      fs.writeFileSync(part + '.etag', '"old"');
    },
    async download(options) {
      const result = await downloadPortable({
        info, url, exe, fetch, progress() {}, verifying() { verified = true; }, ...options,
      });
      assert.ok(verified);
      assert.equal(result, file);
      assert.deepEqual(fs.readFileSync(file), bytes);
      assert.equal(fs.readFileSync(exe, 'utf8'), 'running');
      assert.equal(fs.existsSync(part), false);
    },
  };
}

for (const mode of ['resume', 'ignored', 'changed', 'bad range']) {
  test('portable range request: ' + mode, async t => {
    const requests = [];
    const job = await setup(t, (req, res) => {
      requests.push(req.headers);
      if (mode === 'ignored' || !req.headers.range) return res.end(bytes);
      res.writeHead(206, {
        ETag: mode === 'changed' ? '"new"' : '"old"',
        'Content-Range': mode === 'bad range' ? 'bytes 4-16/17' : 'bytes 5-' + (bytes.length - 1) + '/' + bytes.length,
      });
      res.end(bytes.subarray(5));
    });
    job.resume();
    if (mode === 'bad range') {
      await assert.rejects(job.download(), { code: 'offline' });
      assert.equal(fs.statSync(job.part).size, 5);
    } else await job.download();
    assert.equal(requests.length, mode === 'changed' ? 2 : 1);
    assert.equal(requests[0].range, 'bytes=5-');
    assert.equal(requests[0]['if-range'], '"old"');
    assert.equal(requests[1]?.range, undefined);
  });
}

test('corrupt portable never becomes executable and running file cannot be chosen', async t => {
  const job = await setup(t, (_req, res) => res.end(Buffer.alloc(bytes.length)));
  await assert.rejects(job.download(), { code: 'verification' });
  assert.equal(fs.existsSync(job.file), false);
  assert.equal(fs.existsSync(job.part), false);
  await assert.rejects(job.download({ exe: job.file }), /in use/);
});

test('an unfinished copy from elsewhere is replaced, a silent server ends the download', async t => {
  let answer = true;
  const job = await setup(t, (_req, res) => { if (answer) res.end(bytes); else res.write(bytes.subarray(0, 3)); });
  answer = false;
  await assert.rejects(job.download({ stall: 200 }), { code: 'offline' });
  answer = true;
  fs.writeFileSync(job.file, 'half');
  const steps = [];
  await job.download({ downloading: () => steps.push('again'), progress: () => steps.push('data') });
  assert.equal(steps[0], 'again');
  const kept = fs.readdirSync(path.dirname(job.file)).find(f => f.includes('.old-'));
  assert.equal(fs.readFileSync(path.join(path.dirname(job.file), kept), 'utf8'), 'half', 'a file someone put there is kept');
});
