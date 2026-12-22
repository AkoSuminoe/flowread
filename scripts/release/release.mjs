import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import updater from '../../main/updater/manifest.js';
import { linkDownloads, moveUnreleased, nextVersion, releaseNotes } from './lib.mjs';
import { version as current } from './manifest.mjs';
import { repository } from './public.mjs';

process.chdir(fileURLToPath(new URL('../../', import.meta.url)));
const files = ['package.json', 'package-lock.json', 'CHANGELOG.md', 'README.md'];
const { values: options } = parseArgs({ options: {
  'dry-run': { type: 'boolean' }, yes: { type: 'boolean' }, version: { type: 'string' },
} });

function command(program, args, live = false) {
  const result = spawnSync(program, args, { encoding: 'utf8', stdio: live ? 'inherit' : 'pipe' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr?.trim() || [program, ...args].join(' ') + ' failed.');
  return result.stdout?.trimEnd();
}

const git = (...args) => command('git', args);
const gh = (...args) => command('gh', args);
const remote = ref => git('ls-remote', '--refs', 'origin', ref).split(/\s/)[0];
const hasTag = tag => !!git('tag', '--list', tag) || !!remote('refs/tags/' + tag);
const apiNames = (path, query) => gh('api', '--paginate', 'repos/' + repository + path, '--jq', query).split(/\r?\n/);

async function ask(prompt) {
  const input = createInterface({ input: process.stdin, output: process.stdout });
  const controller = new AbortController();
  input.once('SIGINT', () => controller.abort());
  try {
    return (await input.question(prompt, { signal: controller.signal })).trim();
  } finally {
    input.close();
  }
}

async function chooseVersion() {
  if (options.version) return options.version;
  if (options.yes) throw new Error('Supply --version with --yes.');
  const choices = ['patch', 'minor', 'major', 'beta'];
  const versions = choices.map(choice => nextVersion(current, choice));
  console.log('1 Patch    ' + versions[0] + '\n2 Minor    ' + versions[1] +
    '\n3 Major    ' + versions[2] + '\n4 Beta     ' + versions[3] + '\n5 Custom');
  if (!hasTag('v' + current)) {
    console.log('6 Release ' + current + ' as it is');
    versions[5] = current;
  }
  const number = Number(await ask('Choose a release number: '));
  if (number === 5) return ask('Version without v: ');
  if (!versions[number - 1]) throw new Error('Invalid choice.');
  return versions[number - 1];
}

function preflight() {
  if (git('branch', '--show-current') !== 'main') throw new Error('Switch to main first.');
  const status = git('status', '--porcelain', '--untracked-files=all');
  if (status) throw new Error('Commit or set aside these changes first:\n' + status);
  git('var', 'GIT_COMMITTER_IDENT');
  const url = git('remote', 'get-url', '--push', 'origin').toLowerCase().replace(/\.git$/, '');
  const prefixes = ['https://github.com/', 'git@github.com:', 'ssh://git@github.com/'];
  if (!prefixes.some(prefix => url === prefix + repository.toLowerCase())) throw new Error('Origin must push to ' + repository);
  gh('auth', 'status', '--hostname', 'github.com');
  const head = git('rev-parse', 'HEAD');
  if (remote('refs/heads/main') !== head) throw new Error('Sync main with origin before releasing.');
  if (!apiNames('/environments/release/secrets?per_page=100', '.secrets[].name').includes('UPDATE_SIGNING_KEY')) {
    throw new Error('Set UPDATE_SIGNING_KEY in the release environment.');
  }
  return head;
}

async function changelog(text, version) {
  const date = new Date().toISOString().slice(0, 10);
  try {
    return moveUnreleased(text, version, date);
  } catch (error) {
    if (error.code !== 'EMPTY_NOTES' || options.yes) throw error;
  }
  const last = git('-c', 'versionsort.suffix=-', 'tag', '--merged', 'HEAD', '--list', 'v*', '--sort=-version:refname').split(/\r?\n/)[0];
  const draft = git('log', '--no-merges', '--format=- %s', last ? last + '..HEAD' : 'HEAD');
  console.log('Draft from commit subjects:\n' + draft);
  if (!/^y(es)?$/i.test(await ask('Use these notes? [y/N] '))) throw new Error('Add release notes under Unreleased.');
  return moveUnreleased(text, version, date, draft);
}

async function watch(tag, sha) {
  for (let attempt = 0; attempt < 30; attempt++) {
    const runs = JSON.parse(gh('run', 'list', '--repo', repository, '--workflow', 'release.yml',
      '--event', 'push', '--commit', sha, '--json', 'databaseId,headBranch'));
    const run = runs.find(r => r.headBranch === tag);
    if (run) {
      command('gh', ['run', 'watch', String(run.databaseId), '--repo', repository, '--exit-status'], true);
      return;
    }
    await delay(5000);
  }
  throw new Error('No release run appeared for ' + tag + '. Check GitHub Actions.');
}

async function release() {
  console.log('Current version: ' + current);
  const originals = files.map(file => readFileSync(file, 'utf8')); // Read first: the next line makes sure they are committed.
  const head = preflight();
  const version = await chooseVersion();
  if (updater.compareVersions(version, current) < 0) throw new Error('Cannot release an older version.');
  const tag = 'v' + version;
  if (hasTag(tag)) throw new Error('Tag already exists: ' + tag);
  if (apiNames('/releases?per_page=100', '.[].tag_name').includes(tag)) throw new Error('Release already exists: ' + tag);

  const updated = originals.slice(0, 2).map(text => {
    const data = JSON.parse(text);
    data.version = version;
    if (data.packages) data.packages[''].version = version;
    return version === current ? text : JSON.stringify(data, null, 2) + '\n';
  });
  updated.push(await changelog(originals[2], version), linkDownloads(originals[3], version));
  console.log(tag + '\n' + releaseNotes(updated[2], version).notes);
  const changed = files.filter((file, i) => originals[i] !== updated[i]);
  console.log(changed.length ? 'Files to update: ' + changed.join(', ') : 'Tag the current commit.');
  if (options['dry-run']) return;

  const edited = () => files.filter((file, i) => readFileSync(file, 'utf8') !== updated[i]);
  let pushed = false;
  let commit;
  if (files.some((file, i) => readFileSync(file, 'utf8') !== originals[i])) throw new Error('A release file changed meanwhile. Start again.');
  try {
    files.forEach((file, i) => { if (changed.includes(file)) writeFileSync(file, updated[i]); });
    console.log(git('diff', '--stat', '--', ...files));
    if (!options.yes && !/^y(es)?$/i.test(await ask('Test and publish ' + tag + '? [y/N] '))) {
      console.log('Cancelled.');
      return;
    }
    for (const script of ['lint', 'test', 'test:sim', 'test:e2e']) {
      command(process.env.ComSpec || 'cmd.exe', ['/d', '/c', 'npm.cmd', 'run', script], true);
    }
    if (git('rev-parse', 'HEAD') !== head || remote('refs/heads/main') !== head) throw new Error('Main changed during testing.');
    if (edited().length) throw new Error('These files changed during testing: ' + edited().join(', '));
    if (changed.length) {
      git('commit', '--only', '-m', 'Release ' + tag, '--', ...files);
      commit = git('rev-parse', 'HEAD');
      git('push', 'origin', 'HEAD:refs/heads/main');
    }
    pushed = true;
  } finally {
    if (!pushed && changed.length) {
      if (commit) {
        git('update-ref', 'refs/heads/main', head, commit);
        git('restore', '--staged', '--', ...files);
      }
      const kept = edited(); // Never undo what someone else wrote meanwhile.
      files.forEach((file, i) => { if (changed.includes(file) && !kept.includes(file)) writeFileSync(file, originals[i]); });
    }
  }

  git('tag', '-a', tag, '-m', 'FlowRead ' + version, commit || head);
  git('push', 'origin', 'refs/tags/' + tag);
  await watch(tag, commit || head);
  command(process.execPath, ['scripts/release/public.mjs'], true);
}

await release().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
