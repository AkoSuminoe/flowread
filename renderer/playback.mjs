export function createPlayback({
  clock, pacing = 'voice', wpm = 140, onChange = () => {}, advance = () => true,
  cost = () => 1, blocked = () => false,
}) {
  let status = pacing === 'voice' ? 'running' : 'ready';
  let countdown = 0, deadline = 0, frame = null, last = 0, credit = 0;
  const snapshot = () => ({ status, pacing, countdown });

  function schedule() {
    if (frame === null && (status === 'countdown' || status === 'running' && pacing === 'timed'))
      frame = clock.request(tick);
  }

  function transition(next, seconds = 0) {
    if (frame !== null) clock.cancel(frame);
    frame = null;
    status = next;
    countdown = seconds;
    last = clock.now();
    deadline = last + seconds * 1000;
    onChange(snapshot());
    schedule();
  }

  function tick() {
    frame = null;
    const now = clock.now();
    const elapsed = Math.min(100, Math.max(0, now - last));
    last = now;
    if (status === 'countdown') {
      const left = Math.ceil((deadline - now) / 1000);
      if (left <= 0) return transition('running');
      if (left !== countdown) {
        countdown = left;
        onChange(snapshot());
      }
    } else if (!blocked()) {
      credit += elapsed * wpm;
      const threshold = 60000 * cost();
      if (credit >= threshold) {
        credit -= threshold;
        if (!advance()) {
          credit = 0;
          return transition('paused');
        }
      }
    }
    schedule();
  }

  return {
    snapshot,
    toggle(seconds = 0) {
      if (pacing === 'scroll') return;
      if (status === 'ready' && seconds > 0) return transition('countdown', seconds);
      transition(status === 'running' || status === 'countdown' ? 'paused' : 'running');
    },
    restart() {
      credit = 0;
      transition(pacing === 'voice' ? 'running' : 'ready');
    },
    startCountdown(seconds) {
      if (pacing !== 'scroll') transition(seconds > 0 ? 'countdown' : 'running', seconds);
    },
    setPacing(value) {
      if (pacing === value) return;
      pacing = value;
      credit = 0;
      transition(value === 'voice' ? 'running' : 'ready');
    },
    setWpm(value) { wpm = value; },
    seek() { credit = 0; last = clock.now(); },
  };
}
