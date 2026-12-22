export function fakeClock() {
  let now = 0, id = 0;
  const frames = new Map();
  return {
    now: () => now,
    request(fn) { frames.set(++id, fn); return id; },
    cancel: key => frames.delete(key),
    get count() { return frames.size; },
    step(ms) {
      now += ms;
      const current = [...frames.values()];
      frames.clear();
      current.forEach(fn => fn(now));
    },
  };
}
