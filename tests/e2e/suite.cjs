const { launch } = require('./harness.cjs');

const PARALLEL = 3;

// What the app was doing when a test failed, for machines where nobody can look at the screen.
function look(t) {
  const read = t.page.evaluate(async () => {
    const { state } = await import('./renderer/state.mjs');
    const { mode, pacing, panel, editing, marking, choice, whatsNew } = state;
    return { mode, pacing, panel, editing, marking, choice, whatsNew: !!whatsNew, shown: [...document.querySelectorAll('.active')].map((e) => e.id), size: [innerWidth, innerHeight], focus: document.activeElement?.id };
  }).then((v) => JSON.stringify(v), (e) => e.message);
  const slow = new Promise((resolve) => setTimeout(resolve, 3000, 'no answer from the page'));
  return Promise.race([read, slow]).then((v) => [v, ...t.problems].join(' | '));
}

// Each test gets a fresh app and profile, so tests can run side by side. Failures do not stop the group.
async function suite(tests, { parallel = PARALLEL } = {}) {
  let failed = 0;
  const only = process.env.E2E_ONLY;
  const queue = only ? tests.filter(([name]) => name.includes(only)) : [...tests];
  if (!queue.length) { console.log(`  FAIL  no test matches E2E_ONLY="${only}"`); process.exit(1); }
  const run = async ([name, opts, fn]) => {
    const started = Date.now();
    let t;
    const lines = [];
    try {
      t = await launch(opts);
      t.note = (s) => lines.push(`        ${s}`);
      await fn(t);
      if (t.problems.length) throw new Error(`Renderer errors: ${t.problems.join(' | ')}`);
      lines.unshift(`  pass  ${name} (${Date.now() - started} ms)`);
    } catch (err) {
      failed++;
      lines.unshift(`  FAIL  ${name}: ${err.message.split('\n').slice(0, 6).join(' ')}`);
      if (t) lines.push(`        state: ${await look(t)}`);
    } finally {
      if (t) await t.close();
    }
    console.log(lines.join('\n'));
  };
  await Promise.all(Array.from({ length: parallel }, async () => { while (queue.length) await run(queue.shift()); }));
  process.exit(failed ? 1 : 0);
}

module.exports = { suite };
