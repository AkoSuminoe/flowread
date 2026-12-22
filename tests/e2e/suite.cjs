const { launch } = require('./harness.cjs');

// Each test gets a fresh app. Failures are reported and do not stop the group.
async function suite(tests) {
  let failed = 0;
  for (const [name, opts, fn] of tests) {
    const started = Date.now();
    let t;
    try {
      t = await launch(opts);
      await fn(t);
      if (t.problems.length) throw new Error(`Renderer errors: ${t.problems.join(' | ')}`);
      console.log(`  pass  ${name} (${Date.now() - started} ms)`);
    } catch (err) {
      failed++;
      console.log(`  FAIL  ${name}: ${err.message}`);
    } finally {
      if (t) await t.close();
    }
  }
  process.exit(failed ? 1 : 0);
}

module.exports = { suite };
