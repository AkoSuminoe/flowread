import { $, state, doc, on } from './state.mjs';
import { parseScript } from './script-parser.mjs';
import { computeSlides } from './slides.mjs';
import { scheduleScroll } from './scroll-controller.mjs';

let paintedCur = -1;
let paintedReadEnd = 0;
let paintedSent = -1;
let paintedLine = [];
let lineRaf = 0;

function sentenceBounds(sIdx) {
  const start = doc.sentences[sIdx];
  const end = sIdx + 1 < doc.sentences.length ? doc.sentences[sIdx + 1] : doc.words.length;
  return [start, end];
}

function clearLineHighlight() {
  for (let i = 0; i < paintedLine.length; i++) {
    const w = doc.words[paintedLine[i]];
    if (w && w.el) w.el.classList.remove('line-cur');
  }
  paintedLine = [];
}

export function refreshLineHighlight() {
  if (state.highlight !== 'line' || !doc.words.length) {
    clearLineHighlight();
    return;
  }
  const cur = Math.max(0, Math.min(doc.words.length - 1, doc.pointer));
  const curBox = wordBox(cur);
  if (!curBox.height) {
    clearLineHighlight();
    return;
  }
  const tol = Math.max(4, curBox.height * 0.5);
  const nextLine = [cur];

  for (let i = cur - 1; i >= 0; i--) {
    const b = wordBox(i);
    if (Math.abs(b.top - curBox.top) > tol) break;
    nextLine.push(i);
  }
  for (let i = cur + 1; i < doc.words.length; i++) {
    const b = wordBox(i);
    if (Math.abs(b.top - curBox.top) > tol) break;
    nextLine.push(i);
  }

  clearLineHighlight();
  for (let i = 0; i < nextLine.length; i++) {
    const w = doc.words[nextLine[i]];
    if (w && w.el) w.el.classList.add('line-cur');
  }
  paintedLine = nextLine;
}

function scheduleLineHighlight() {
  if (state.highlight !== 'line') {
    clearLineHighlight();
    return;
  }
  if (lineRaf) return;
  lineRaf = requestAnimationFrame(() => {
    lineRaf = 0;
    refreshLineHighlight();
  });
}

export function updateProgress() {
  const fill = $('progressFill');
  if (!fill) return;
  const total = doc.words.length;
  const ratio = total > 0 ? Math.max(0, Math.min(1, doc.pointer / total)) : 0;
  fill.style.transform = `scaleX(${ratio})`;
}

export function renderScript() {
  const root = $('follow');
  root.textContent = '';

  const parsed = parseScript(state.script);
  Object.assign(doc, {
    words: parsed.words,
    heads: parsed.heads,
    paras: parsed.paras,
    sentences: parsed.sentences,
  });

  paintedCur = -1;
  paintedReadEnd = 0;
  paintedSent = -1;
  paintedLine = [];

  const marginLayer = document.createElement('div');
  marginLayer.id = 'slideMarginLayer';
  root.appendChild(marginLayer);

  if (!parsed.words.length && !parsed.heads.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = 'No script loaded yet. Open Settings to load a file or sample script, or open the editor to write one.';
    root.appendChild(empty);
    computeSlides();
    updateProgress();
    return;
  }

  const body = document.createElement('div');
  body.className = 'script-body';
  const frag = document.createDocumentFragment();
  let headIdx = 0;

  for (let bi = 0; bi < parsed.blocks.length; bi++) {
    const b = parsed.blocks[bi];
    if (b.type === 'heading') {
      const div = document.createElement('div');
      div.className = 'slide-head';
      const titleSpan = document.createElement('span');
      titleSpan.className = 'slide-head-title';
      titleSpan.textContent = b.title;
      div.appendChild(titleSpan);
      doc.heads[headIdx++].el = div;
      frag.appendChild(div);
      continue;
    }
    if (b.type === 'blank') {
      const blank = document.createElement('div');
      blank.className = 'sblank';
      blank.setAttribute('aria-hidden', 'true');
      frag.appendChild(blank);
      continue;
    }
    const lineEl = document.createElement('div');
    lineEl.className = 'sline';
    const parts = b.parts;
    for (let pi = 0; pi < parts.length; pi++) {
      const part = parts[pi];
      if (part.w === undefined) {
        lineEl.appendChild(document.createTextNode(part.text));
        continue;
      }
      const span = document.createElement('span');
      const w = doc.words[part.w];
      span.className = w.key ? 'w key' : 'w';
      span.textContent = part.text;
      span._wi = part.w;
      w.el = span;
      lineEl.appendChild(span);
    }
    frag.appendChild(lineEl);
  }

  body.appendChild(frag);
  root.appendChild(body);

  const cur = Math.max(0, Math.min(doc.words.length, doc.pointer));
  paint(0, cur);
  computeSlides();
  updateProgress();
  scheduleScroll(true);
}

// Incremental O(changed words + affected sentences) paint.
export function paint(prev, next) {
  const len = doc.words.length;
  const cur = Math.max(0, Math.min(len, typeof next === 'number' ? next : doc.pointer));

  // 1. Update read state only for the delta between paintedReadEnd and cur.
  if (cur > paintedReadEnd) {
    for (let i = paintedReadEnd; i < cur; i++) {
      const w = doc.words[i];
      if (w && w.el) w.el.classList.add('read');
    }
  } else if (cur < paintedReadEnd) {
    for (let i = cur; i < paintedReadEnd; i++) {
      const w = doc.words[i];
      if (w && w.el) w.el.classList.remove('read');
    }
  }
  paintedReadEnd = cur;

  // 2. Update current word underline.
  if (paintedCur !== cur) {
    if (paintedCur >= 0 && paintedCur < len && doc.words[paintedCur].el) {
      doc.words[paintedCur].el.classList.remove('cur');
    }
    if (cur >= 0 && cur < len && doc.words[cur].el) {
      doc.words[cur].el.classList.add('cur');
      paintedCur = cur;
    } else {
      paintedCur = -1;
    }
  }

  // 3. Update sentence highlight only when crossing a sentence boundary.
  const nextSent = cur >= 0 && cur < len ? doc.words[cur].s : -1;
  if (nextSent !== paintedSent) {
    if (paintedSent >= 0 && paintedSent < doc.sentences.length) {
      const [s0, s1] = sentenceBounds(paintedSent);
      for (let i = s0; i < s1; i++) {
        const w = doc.words[i];
        if (w && w.el) w.el.classList.remove('sent');
      }
    }
    if (nextSent >= 0 && nextSent < doc.sentences.length) {
      const [s0, s1] = sentenceBounds(nextSent);
      for (let i = s0; i < s1; i++) {
        const w = doc.words[i];
        if (w && w.el) w.el.classList.add('sent');
      }
    }
    paintedSent = nextSent;
  }

  // 4. Line highlight only when active.
  if (state.highlight === 'line') {
    refreshLineHighlight();
  } else if (paintedLine.length) {
    clearLineHighlight();
  }

  updateProgress();
}

// Returns visual line box inside #follow content, even for wrapped words or words next to headings.
export function wordBox(i) {
  const len = doc.words.length;
  if (!len) return { top: 0, height: 0 };
  const idx = Math.max(0, Math.min(len - 1, i));
  const el = doc.words[idx] && doc.words[idx].el;
  if (!el) return { top: 0, height: 0 };
  const root = $('follow');
  const rootRect = root.getBoundingClientRect();
  const rects = el.getClientRects();
  let rect = null;
  for (let r = 0; r < rects.length; r++) {
    if (rects[r].height > 0) { rect = rects[r]; break; }
  }
  if (!rect) rect = el.getBoundingClientRect();
  return {
    top: rect.top - rootRect.top - root.clientTop + root.scrollTop,
    height: rect.height,
  };
}

on('pointer', updateProgress);
on('view', scheduleLineHighlight);
window.addEventListener('resize', scheduleLineHighlight);
