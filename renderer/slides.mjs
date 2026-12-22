import { $, store, state, doc, on } from './state.mjs';
import { status, renderChrome } from './chrome.mjs';
import { hash } from './script-parser.mjs';
import { renderScript, wordBox } from './reader-view.mjs';
import { jumpTo } from './follow.mjs';
import { scheduleScroll } from './scroll-controller.mjs';
import { leaveEdit } from './editor.mjs';

let lastSlideSnapshot = [];
let activeRenameCancel = null;
let marginRaf = 0;

function saveSlideInfo() {
  store.set('slides', JSON.stringify(doc.slideInfo));
}

export function paraStarts() {
  return [...new Set(doc.paras)].filter((w) => w < doc.words.length);
}

export function positionMarginBadges() {
  const layer = $('slideMarginLayer');
  if (!layer) return;
  const badges = layer.querySelectorAll('.sbadge.margin-badge');
  if (!badges.length) return;
  // Read every position first, then write: alternating forces a layout per badge.
  const placed = [...badges].filter((b) => doc.slides[+b.dataset.s]).map((b) => [b, wordBox(doc.slides[+b.dataset.s].w).top]);
  let prevTop = -Infinity;
  for (const [b, top] of placed) {
    prevTop = Math.max(top, prevTop + 22); // two marks on one visual line must not overlap
    b.style.top = Math.round(prevTop) + 'px';
  }
}

function schedulePositionBadges() {
  if (marginRaf) return;
  marginRaf = requestAnimationFrame(() => {
    marginRaf = 0;
    positionMarginBadges();
  });
}

export function computeSlides() {
  document.querySelectorAll('#follow .sbadge').forEach((n) => n.remove());
  const mode = doc.slideInfo ? doc.slideInfo.mode : 'none';
  let list = [];
  if (mode === 'auto') {
    list = doc.heads.filter((h) => h.w < doc.words.length).map((h) => ({ w: h.w, name: h.title }));
  } else if (mode === 'para') {
    list = paraStarts().map((w) => ({ w, name: '' }));
  } else if (mode === 'manual') {
    const seen = new Set();
    list = (doc.slideInfo.marks || [])
      .filter((m) => Number.isInteger(m.w) && m.w >= 0 && m.w < doc.words.length && !seen.has(m.w) && seen.add(m.w))
      .sort((a, b) => a.w - b.w)
      .map((m) => ({ w: m.w, name: m.name || '' }));
  }
  doc.slides = list;

  const marginLayer = $('slideMarginLayer');
  doc.slides.forEach((s, i) => {
    const head = doc.heads.find((h) => h.w === s.w);
    s.head = head || null;
    const b = document.createElement('span');
    b.className = head ? 'sbadge head-badge' : 'sbadge margin-badge';
    b.dataset.s = String(i);
    const label = (!s.name || mode !== 'manual') ? `S${i + 1}` : `S${i + 1} · ${s.name}`;
    b.textContent = label;
    b.dataset.tip = s.name ? `Slide ${i + 1}: ${s.name}` : `Slide ${i + 1}`;
    if (head && head.el) {
      head.el.prepend(b);
    } else if (marginLayer) {
      marginLayer.appendChild(b);
    }
  });

  // Snapshot slide anchors only when slideInfo matches the current script,
  // so renderScript() before onScriptChanged() does not clobber the previous script's anchors.
  if (doc.slideInfo && doc.slideInfo.hash === hash(state.script)) {
    lastSlideSnapshot = doc.slides.map((s) => ({
      w: s.w,
      name: mode === 'manual' ? s.name : '',
      title: s.head ? s.head.title : null,
      key: doc.words.slice(s.w, s.w + 4).map((x) => x.n).join(' '),
    }));
  }

  lastCurBadge = -2;
  updateSlideLabel();
  updateSlideSummary();
  schedulePositionBadges();
  scheduleScroll();
}

function currentSlide() {
  let idx = -1;
  for (let i = 0; i < doc.slides.length; i++) {
    if (doc.slides[i].w <= doc.pointer) idx = i;
    else break;
  }
  return idx;
}

let lastCurBadge = -2;
export function updateSlideLabel() {
  const idx = currentSlide();
  $('slideLabel').textContent = doc.slides.length ? `S${Math.max(idx + 1, 0)}/${doc.slides.length}` : '';
  if (idx !== lastCurBadge) {
    document.querySelectorAll('#follow .sbadge.cur').forEach((n) => n.classList.remove('cur'));
    const b = document.querySelector(`#follow .sbadge[data-s="${idx}"]`);
    if (b) b.classList.add('cur');
    lastCurBadge = idx;
  }
}

export function updateSlideSummary() {
  const mode = doc.slideInfo ? doc.slideInfo.mode : 'none';
  const how = { auto: 'from # headings', para: 'from paragraphs', manual: 'marked manually', none: '' }[mode] || '';
  const el = $('slideSummary');
  if (!el) return;
  const n = doc.slides.length;
  el.textContent = n ? `${n} ${n === 1 ? 'slide' : 'slides'} (${how})` : 'None';
}

export function gotoSlide(n) {
  if (!doc.slides.length) {
    status('No slides defined — open Settings › Script to mark slides.', { ms: 4000 });
    return;
  }
  const s = doc.slides[n - 1];
  if (!s) {
    status(`Slide ${n} does not exist (${doc.slides.length} total).`, { ms: 2500 });
    return;
  }
  jumpTo(s.w);
  status(`Slide ${n}${s.name ? ' · ' + s.name : ''}`, { info: true, ms: 1400 });
}

export function slideStep(dir) {
  if (!doc.slides.length) { gotoSlide(1); return; }
  const idx = currentSlide();
  if (dir > 0) gotoSlide(Math.min(idx + 2, doc.slides.length));
  else if (idx >= 0 && doc.pointer > doc.slides[idx].w) gotoSlide(idx + 1);
  else gotoSlide(Math.max(idx, 1));
}

// Called after renderScript() + follow.scriptLoaded() when a script is loaded or edited.
export function onScriptChanged(isNew) {
  const h = hash(state.script);
  const old = lastSlideSnapshot;
  if (state.choice) { state.choice = false; renderChrome(); } // the question was about the previous script

  if (!doc.words.length && !doc.heads.length && state.script.trim()) {
    renderScript();
  }
  if (doc.slideInfo && doc.slideInfo.hash === h) {
    computeSlides();
    return;
  }

  const hasHeads = doc.heads.some((x) => x.w < doc.words.length);
  if (!isNew && doc.slideInfo && doc.slideInfo.mode === 'manual') {
    let lost = 0;
    let shift = 0;
    const usedHeads = new Set();
    doc.slideInfo = {
      hash: h,
      mode: 'manual',
      marks: old.map((o) => {
        let best = -1;
        if (o.title !== null) {
          const hd = doc.heads.find((x) => x.title === o.title && !usedHeads.has(x) && x.w < doc.words.length);
          if (hd) { usedHeads.add(hd); best = hd.w; }
        }
        if (best < 0 && o.key) {
          const expect = o.w + shift;
          for (let i = 0; i < doc.words.length; i++) {
            if (doc.words.slice(i, i + 4).map((x) => x.n).join(' ') !== o.key) continue;
            if (best < 0 || Math.abs(i - expect) < Math.abs(best - expect)) best = i;
          }
        }
        if (best < 0) {
          lost++;
          best = Math.max(0, Math.min(o.w + shift, doc.words.length - 1));
        } else {
          shift = best - o.w;
        }
        return { w: best, name: o.name };
      }),
    };
    saveSlideInfo();
    computeSlides();
    if (lost) {
      status(`Script edited — ${lost} slide ${lost === 1 ? 'mark' : 'marks'} could not be matched. Check them in Settings › Script.`, { ms: 7000 });
    }
    return;
  }

  if (hasHeads) {
    doc.slideInfo = { hash: h, mode: 'auto', marks: [] };
    saveSlideInfo();
    computeSlides();
    status(`${doc.slides.length} ${doc.slides.length === 1 ? 'slide' : 'slides'} found from # headings`, { info: true, ms: 3000 });
    return;
  }

  doc.slideInfo = { hash: h, mode: 'none', marks: [] };
  saveSlideInfo();
  computeSlides();
  if (doc.words.length) openChoice();
}

function openChoice() {
  const n = paraStarts().length;
  $('choiceText').textContent = n >= 2
    ? `This script has no # slide headings. ${n} paragraphs were found — use each paragraph as a slide, or mark slide starts manually.`
    : 'This script has no # slide headings. You can mark slide starts manually or continue without slides.';
  $('choicePara').disabled = n < 2;
  $('choicePara').textContent = n >= 2 ? `Use paragraphs (${n} slides)` : 'Use paragraphs';
  state.choice = true;
  renderChrome();
}

export function setSlideMode(mode) {
  doc.slideInfo = {
    hash: hash(state.script),
    mode,
    marks: mode === 'manual' && doc.slideInfo ? (doc.slideInfo.marks || []) : [],
  };
  saveSlideInfo();
  computeSlides();
}

$('choicePara').onclick = () => {
  state.choice = false;
  setSlideMode('para');
  renderChrome();
  status(`${doc.slides.length} slides set from paragraphs`, { info: true, ms: 2500 });
};
$('choiceManual').onclick = () => { state.choice = false; enterMarking(); };
$('choiceNone').onclick = () => { state.choice = false; setSlideMode('none'); renderChrome(); };

// ---------- marking mode ----------
export function enterMarking() {
  if (!doc.words.length) {
    status('Load or write a script first.', { ms: 2500 });
    return;
  }
  if (state.editing && !leaveEdit()) return;
  state.marking = true;
  renderChrome();
  schedulePositionBadges();
}

export function leaveMarking() {
  state.marking = false;
  const ren = document.querySelector('#follow .sbadge input');
  if (ren) ren.blur();
  renderChrome();
  computeSlides();
  scheduleScroll(true);
  status(
    doc.slides.length
      ? `${doc.slides.length} ${doc.slides.length === 1 ? 'slide' : 'slides'} saved`
      : 'No slides marked',
    { info: true, ms: 2500 }
  );
}

function ensureManual() {
  if (doc.slideInfo && doc.slideInfo.mode === 'manual') return;
  doc.slideInfo = {
    hash: hash(state.script),
    mode: 'manual',
    marks: doc.slides.map((s) => ({ w: s.w, name: s.head ? '' : s.name })),
  };
}

function toggleMark(wi) {
  ensureManual();
  const marks = doc.slideInfo.marks;
  const at = marks.findIndex((m) => m.w === wi);
  if (at >= 0) marks.splice(at, 1);
  else marks.push({ w: wi, name: '' });
  saveSlideInfo();
  computeSlides();
}

export function isRenamingSlide() {
  return !!activeRenameCancel;
}

export function cancelSlideRename() {
  if (activeRenameCancel) activeRenameCancel();
}

function renameSlide(si, badge) {
  const s = doc.slides[si];
  if (!s || badge.querySelector('input')) return;
  const input = document.createElement('input');
  input.value = s.name || '';
  input.placeholder = 'Slide name';
  input.setAttribute('aria-label', `Rename slide ${si + 1}`);
  badge.classList.add('is-renaming');
  badge.textContent = `S${si + 1}`;
  badge.appendChild(input);
  input.focus();
  input.select();

  let finished = false;
  const done = (save) => {
    if (finished) return;
    finished = true;
    activeRenameCancel = null;
    if (save) {
      ensureManual();
      const m = doc.slideInfo.marks.find((x) => x.w === s.w);
      if (m) m.name = input.value.trim();
      saveSlideInfo();
    }
    computeSlides();
  };
  activeRenameCancel = () => done(false);

  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); done(true); }
    else if (e.key === 'Escape') { e.preventDefault(); done(false); }
  });
  input.addEventListener('blur', () => done(true), { once: true });
  input.addEventListener('click', (e) => e.stopPropagation());
}

$('markDone').onclick = () => leaveMarking();

$('follow').addEventListener('click', (e) => {
  const badge = e.target.closest('.sbadge');
  const head = e.target.closest('.slide-head');
  const word = e.target.closest('.w');
  if (state.marking) {
    if (badge) {
      const s = doc.slides[+badge.dataset.s];
      if (s) toggleMark(s.w);
      return;
    }
    if (word) {
      const wi = typeof word._wi === 'number' ? word._wi : +word.dataset.i;
      if (Number.isInteger(wi)) toggleMark(wi);
    }
    return;
  }
  if (badge) { gotoSlide(+badge.dataset.s + 1); return; }
  if (head) {
    const h = doc.heads.find((x) => x.el === head);
    if (h && h.w < doc.words.length) jumpTo(h.w);
    return;
  }
  if (word) {
    const wi = typeof word._wi === 'number' ? word._wi : +word.dataset.i;
    if (Number.isInteger(wi)) {
      jumpTo(wi);
      status('Resumed from here', { info: true, ms: 1200 });
    }
  }
});

$('follow').addEventListener('contextmenu', (e) => {
  const badge = e.target.closest('.sbadge');
  if (!badge || !state.marking) return;
  e.preventDefault();
  e.stopPropagation();
  renameSlide(+badge.dataset.s, badge);
});

on('view', schedulePositionBadges);
window.addEventListener('resize', schedulePositionBadges);
