import { indexWords, tokenize } from './text-normalize.mjs';

function closeSpelling(a, b) {
  const max = b.length >= 8 ? 2 : 1;
  if (b.length < 4 || Math.abs(a.length - b.length) > max || /\d/.test(a + b)) return false;
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = row[0], min = i;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const old = row[j];
      row[j] = Math.min(old + 1, row[j - 1] + 1, diagonal + Number(a[i - 1] !== b[j - 1]));
      min = Math.min(min, row[j]);
      diagonal = old;
    }
    if (min > max) return false;
  }
  return row[b.length] <= max;
}

// Each row scores all possible script endpoints for a complete speech prefix.
// Ignoring extra speech is free. Crossing unread script words costs evidence.
function align(script, weights, base, heard, cache) {
  const size = Math.min(script.length - base, heard.length + 6);
  // Reuse only rows whose entire input prefix and script origin still agree.
  let prefix = 0;
  if (base === cache.base) {
    while (prefix < heard.length && heard[prefix] === cache.heard[prefix]) prefix++;
  }
  const saved = cache.rows.get(prefix);
  if (!saved) prefix = 0;
  for (const index of cache.rows.keys()) if (index > prefix) cache.rows.delete(index);
  cache.base = base;
  cache.heard = heard;
  let row = saved?.row ?? Float64Array.from({ length: 7 }, (_, i) => -1.6 * i);
  let end = saved?.end ?? base, score = saved?.score ?? 0, used = saved?.used ?? 0;
  for (let i = prefix; i < heard.length; i++) {
    const limit = Math.min(size, i + 7);
    const next = new Float64Array(limit + 1);
    const expected = end;
    for (let j = 1; j <= limit; j++) {
      const match = heard[i] === script[base + j - 1];
      const near = !match && base + j - 1 === expected &&
        heard[i] !== script[expected - 1] && heard[i] !== script[expected + 1] &&
        closeSpelling(heard[i], script[expected]);
      const diagonal = row[j - 1] + (match ? weights[base + j - 1] : near ? 1 : -0.95);
      next[j] = Math.max(j === i + 7 ? -Infinity : row[j], next[j - 1] - 1.6, diagonal);
      if ((match || near) && diagonal > score + 0.001) {
        score = diagonal;
        end = base + j;
        used = i + 1;
      }
    }
    row = next;
    if (i >= heard.length - 8) cache.rows.set(i + 1, { row, end, score, used });
    cache.rows.delete(i - 7);
  }
  return { end, score, used };
}

// Locate pre-jump speech even if recognition revises its prefix.
function afterAnchor(all, anchor) {
  if (!anchor.length) return all;
  const width = Math.min(3, anchor.length);
  for (let delta = 0; delta <= 4; delta++) {
    for (const end of [anchor.length - delta, anchor.length + delta]) {
      if (end < width || end > all.length) continue;
      let n = 0;
      while (n < width && all[end - n - 1] === anchor[anchor.length - n - 1]) n++;
      if (n === width) return all.slice(end);
    }
  }
  return all.slice(anchor.length);
}

export function createTracker(words) {
  const { tokens, owners, starts } = indexWords(words);
  const cache = { rows: new Map() };
  const locations = new Map();
  tokens.forEach((token, i) => {
    if (!locations.has(token)) locations.set(token, []);
    locations.get(token).push(i);
  });
  const weights = tokens.map(t => 2 + Math.min(1.2, Math.log(tokens.length / locations.get(t).length) / 6));

  function boundaryAt(i) {
    const w = owners[i];
    return w < words.length && starts[w] === i && (!w || words[w].s !== words[w - 1].s || /[.!?]$/.test(words[w - 1].raw));
  }

  function rereadStart(segment) {
    if (segment.length < 3 || segment.length > 10) return null;
    let start = base - 1;
    while (start >= 0 && start >= base - 40 && !boundaryAt(start)) start--;
    const end = start + segment.length;
    if (start < 0 || start < base - 40 || end > base - 3 ||
        !segment.every((t, i) => tokens[start + i] === t)) return null;
    if (segment.length < 5 && locations.get(segment[0]).some(j => j >= base && j <= base + 60 &&
        segment.every((t, i) => tokens[j + i] === t))) return null;
    return { start, end, score: segment.length * 2, boundary: true, confident: true };
  }

  // Repeated openings ("We will build ...") fit in many places. A forward jump needs
  // two matched words that the text around the current position does not contain,
  // or a match too long to be a stumble.
  function distinct(query, hit) {
    if (hit.matches >= 10) return true;
    const near = new Set(tokens.slice(Math.max(0, pos - 14), pos + 6));
    const there = new Set(tokens.slice(hit.start, hit.end));
    return new Set(query.filter(t => there.has(t) && !near.has(t))).size >= 2;
  }

  function locate(tail, fresh, final) {
    if (tail.length < 3) return null;
    const query = tail.flat();
    let best, runner = 0, nearest, nearby = 0;
    // Walk backwards so a bad prefix cannot hide a strong new suffix.
    for (const last of locations.get(query.at(-1)) ?? []) {
      let j = last, score = 0, matches = 0, errors = 0;
      for (let k = query.length - 1; k >= 0 && j >= 0; k--, j--) {
        if (query[k] !== tokens[j]) {
          if (++errors > 2) break;
          score -= 1.2;
          if (query[k - 1] === tokens[j]) j++;
          else if (query[k] === tokens[j - 1]) k++;
          continue;
        }
        matches++;
        score += weights[j];
        if (matches < 3) continue;
        const end = last + 1;
        const hit = { start: j, end, score, matches, errors, boundary: boundaryAt(j) };
        if (end >= pos - 3 && end <= pos + 6) nearby = Math.max(nearby, score);
        const complete = final && hit.boundary && matches >= 5 && fresh >= 5 &&
          (end >= tokens.length - 1 || boundaryAt(end) || boundaryAt(end + 1));
        if (end > pos && (matches >= 10 || complete) && (!nearest || end <= nearest.end)) nearest = hit;
        if (!best || score > best.score) {
          if (best && best.end !== end) runner = best.score;
          best = hit;
        } else if (best.end !== end) runner = Math.max(runner, score);
      }
    }
    if (!best) return null;
    const ambiguous = best.score - runner < 2;
    if (ambiguous) {
      if (!nearest || nearest.score < best.score - 1 || nearby >= best.score - 4) return null;
      best = nearest;
    }
    // A revision at the end of a familiar phrase cannot identify a different copy.
    if (Math.abs(best.end - pos) > 6) {
      const width = best.end - best.start;
      for (let end = Math.max(width, pos - 9); end <= pos + 6; end++) {
        let differences = 0;
        for (let i = 1; i <= width && differences <= 1; i++)
          if (tokens[end - i] !== tokens[best.end - i]) differences++;
        const revised = end === pos || tokens[end - 1] !== tokens[best.end - 1];
        if (!differences || (differences === 1 && revised)) return null;
        if (best.start - pos > 55 && query.at(-1) === tokens[end - 1] && query.at(-2) === tokens[end - 2] &&
            query.at(-3) === tokens[end - 3]) return null;
      }
    }
    if (best.end > pos + 6 && (nearby >= best.score - 4 || !distinct(query, best))) return null;
    if (ambiguous) return { ...best, confident: true };
    const distance = best.start - pos;
    const prior = (best.boundary ? 2.5 : 0) - Math.min(5, Math.abs(distance) / 20);
    const forward = distance >= -2 && best.end > pos;
    const sufficient = distance < 55 ? best.matches >= 5 || !best.errors : best.matches >= 5 && !best.errors;
    best.confident = forward && sufficient && fresh >= 3 && best.score + prior >= 10;
    return best.confident || best.matches >= 5 ? best : null;
  }

  let pos = 0, base = 0, tick = 0, undoAt = null, pending = null;
  let previous = [], longest = [], history = [], ignored = [];
  const log = [];
  function move(to, reason, score, heard) {
    if (pos === to) return;
    if (log.length === 200) log.shift();
    log.push({ t: tick, from: owners[pos], to: owners[to], reason, score, tokens: heard.slice(-6) });
    pos = to;
  }

  function seek(i, reason = 'manual') {
    const target = starts[Math.max(0, Math.min(words.length, Math.trunc(i) || 0))];
    move(target, reason, 0, []);
    base = target;
    ignored = longest;
    pending = undoAt = null;
    history = [];
    return owners[pos];
  }

  function update({ text = '', isFinal = false }) {
    tick++;
    const before = owners[pos];
    const groups = [];
    const all = tokenize(text, groups);
    const shortened = all.length < previous.length;
    const growing = all.length > previous.length;
    if (all.length >= longest.length) longest = all;
    const segment = afterAnchor(all, ignored);
    let count = 0, first = groups.length;
    while (first && count < segment.length) count += groups[--first].length;
    const tail = history.concat(groups.slice(Math.max(first, groups.length - 14))).slice(-14);
    let status = 'holding', reason = 'speech';
    if (segment.length && (!shortened || isFinal)) {
      const local = align(tokens, weights, base, segment, cache);
      let candidate = local.used < segment.length || local.end <= pos ||
        local.end > pos + 6 || (segment.length >= 5 && local.score < 9)
        ? locate(tail, segment.length, isFinal) : null;
      if (!candidate && isFinal && local.used < segment.length - 4)
        candidate = locate(tail.slice(0, -1), segment.length - 1, true);
      if (local.end <= pos || candidate?.end > pos + 6)
        candidate = rereadStart(segment) ?? candidate;
      const strongRemote = candidate && Math.abs(candidate.end - local.end) > 6;
      const continuous = local.end - base <= local.used + 3 && local.score >= 9 &&
        (local.score >= 1.6 * local.used || segment[local.used - 2] === tokens[local.end - 2]);
      if (!strongRemote && local.end > pos && (local.end <= pos + 6 || continuous)) {
        move(local.end, reason, local.score, segment);
        status = 'following';
        pending = null;
      } else if (!strongRemote && local.used === segment.length && local.end === pos) {
        status = 'following';
        pending = null;
      } else {
        const hit = candidate;
        status = 'searching';
        if (hit && (hit.end > pos || hit.end < pos - 2)) {
          const backward = hit.end < pos;
          const boundary = hit.boundary;
          const agrees = pending && hit.end > pending.end && hit.end <= pending.end + 3 &&
            segment.length > pending.length;
          const reread = boundary || (agrees && pending.boundary) ||
            (segment.length >= 9 && segment.slice(-9).every((t, i) => t === tokens[hit.end - 9 + i]));
          if ((!backward || reread && !shortened) &&
              (hit.confident || isFinal || agrees)) {
            undoAt = before;
            reason = 'resync';
            move(hit.end, reason, hit.score, tail.flat());
            base = pos;
            ignored = all;
            history = [];
            pending = null;
            status = 'following';
          } else if (growing && (!pending || hit.end !== pending.end)) {
            pending = { ...hit, length: segment.length, boundary };
          }
        } else pending = null;
      }
    }
    if (isFinal) {
      history = reason === 'resync' ? [] : tail.slice(-13);
      base = pos;
      previous = longest = ignored = [];
      pending = null;
    } else if (all.length) previous = all;
    return { pointer: owners[pos], changed: before !== owners[pos], reason, status };
  }

  return {
    update, moveTo: seek, log,
    ignore({ text, isFinal }) {
      previous = isFinal ? [] : tokenize(text);
      if (isFinal || previous.length >= longest.length) longest = previous;
      ignored = longest;
      pending = null;
      base = pos;
      history = [];
    },
    get pointer() { return owners[pos]; },
    get canUndo() { return undoAt !== null; },
    undo() { return undoAt === null ? owners[pos] : seek(undoAt, 'undo'); },
    reset() {
      previous = longest = ignored = [];
      seek(0);
      tick = log.length = 0;
    },
  };
}
