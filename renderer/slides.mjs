import { $, store, state, doc } from './state.mjs';
import { status, renderChrome } from './chrome.mjs';
import { hash } from './script-parser.mjs';
import { renderScript } from './reader-view.mjs';
import { jumpTo } from './follow.mjs';
import { scheduleScroll } from './scroll-controller.mjs';
import { leaveEdit } from './editor.mjs';

function saveSlideInfo() { store.set('slides', JSON.stringify(doc.slideInfo)); }

export function paraStarts() {
  // paragraphs that begin with words (header lines already break paragraphs)
  return [...new Set(doc.paras)].filter((w) => w < doc.words.length);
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
  doc.slides.forEach((s, i) => {
    const head = doc.heads.find((h) => h.w === s.w);
    s.head = head || null;
    const b = document.createElement('span');
    b.className = 'sbadge';
    b.dataset.s = String(i);
    b.textContent = (head || !s.name) ? `S${i + 1}` : `S${i + 1} · ${s.name}`;
    if (head) head.el.prepend(b);
    else doc.words[s.w].el.before(b);
  });
  // headings that are not slide starts stay plain
  updateSlideLabel();
  updateSlideSummary();
  scheduleScroll();
}

function currentSlide() {
  let idx = -1;
  for (let i = 0; i < doc.slides.length; i++) { if (doc.slides[i].w <= doc.pointer) idx = i; else break; }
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
  const how = { auto: '# başlıklarından', para: 'paragraflardan', manual: 'elle işaretlendi', none: '' }[mode] || '';
  $('slideSummary').textContent = doc.slides.length ? `${doc.slides.length} slayt (${how})` : 'Tanımlı değil';
}

export function gotoSlide(n) {
  if (!doc.slides.length) { status('Slayt tanımlı değil — Ayarlar (⚙) > Slaytları işaretle', { ms: 4000 }); return; }
  const s = doc.slides[n - 1];
  if (!s) { status(`Slayt ${n} yok (toplam ${doc.slides.length})`, { ms: 2500 }); return; }
  jumpTo(s.w);
  status(`Slayt ${n}${s.name ? ' · ' + s.name : ''}`, { info: true, ms: 1400 });
}

export function slideStep(dir) {
  if (!doc.slides.length) { gotoSlide(1); return; }
  const idx = currentSlide();
  if (dir > 0) gotoSlide(Math.min(idx + 2, doc.slides.length));
  else if (idx >= 0 && doc.pointer > doc.slides[idx].w) gotoSlide(idx + 1);
  else gotoSlide(Math.max(idx, 1));
}

// ---------- slide setup after a script change ----------
// isNew: loaded a different script (file / builtin / first run). Otherwise: edited in the editor.
export function onScriptChanged(isNew) {
  const h = hash(state.script);
  // Remember each slide start by its words (not its position), so marks survive edits.
  const old = doc.slides.map((s) => ({
    w: s.w, name: s.head ? '' : s.name, head: !!s.head, title: s.head ? s.head.title : null,
    key: doc.words.slice(s.w, s.w + 4).map((x) => x.n).join(' '),
  }));
  const headBased = old.length > 0 && old.every((s) => s.head);
  renderScript();
  if (doc.slideInfo && doc.slideInfo.hash === h) { computeSlides(); return; }
  const hasHeads = doc.heads.some((x) => x.w < doc.words.length);
  // Manual marks that just sat on the '#' headings: keep following the headings.
  if (!isNew && doc.slideInfo && doc.slideInfo.mode === 'manual' && !(headBased && hasHeads)) {
    let lost = 0;
    let shift = 0; // how far the previous mark moved; the next one most likely moved the same
    const usedHeads = new Set();
    doc.slideInfo = {
      hash: h,
      mode: 'manual',
      marks: old.map((o) => {
        let best = -1;
        // a mark on a '#' heading follows that heading (by its title)
        if (o.title !== null) {
          const hd = doc.heads.find((x) => x.title === o.title && !usedHeads.has(x) && x.w < doc.words.length);
          if (hd) { usedHeads.add(hd); best = hd.w; }
        }
        if (best < 0) {
          const expect = o.w + shift;
          for (let i = 0; i < doc.words.length; i++) {
            if (doc.words.slice(i, i + 4).map((x) => x.n).join(' ') !== o.key) continue;
            if (best < 0 || Math.abs(i - expect) < Math.abs(best - expect)) best = i;
          }
        }
        if (best < 0) { lost++; best = Math.max(0, Math.min(o.w + shift, doc.words.length - 1)); }
        else shift = best - o.w;
        return { w: best, name: o.name };
      }),
    };
    saveSlideInfo();
    computeSlides();
    if (lost) status(`Metin değişti — ${lost} slayt işaretinin yeri bulunamadı, kontrol et (Ayarlar > Slaytları işaretle)`, { ms: 7000 });
    return;
  }
  if (hasHeads) {
    doc.slideInfo = { hash: h, mode: 'auto', marks: [] };
    saveSlideInfo();
    computeSlides();
    status(`${doc.slides.length} slayt bulundu (# başlıklarından)`, { info: true, ms: 3500 });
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
    ? `Bu metinde slayt işareti yok. ${n} paragraf buldum: her paragraf bir slayt olabilir, ya da başlangıçları kendin işaretleyebilirsin.`
    : 'Bu metinde slayt işareti yok. Slayt başlangıçlarını kendin işaretleyebilirsin.';
  $('choicePara').disabled = n < 2;
  $('choicePara').textContent = n >= 2 ? `Paragraflardan otomatik (${n} slayt)` : 'Paragraflardan otomatik';
  state.choice = true;
  renderChrome();
}

export function setSlideMode(mode) {
  doc.slideInfo = { hash: hash(state.script), mode, marks: mode === 'manual' && doc.slideInfo ? (doc.slideInfo.marks || []) : [] };
  saveSlideInfo();
  computeSlides();
}

$('choicePara').onclick = () => { state.choice = false; setSlideMode('para'); renderChrome(); status(`${doc.slides.length} slayt tanımlandı`, { info: true, ms: 2500 }); };
$('choiceManual').onclick = () => { state.choice = false; enterMarking(); };
$('choiceNone').onclick = () => { state.choice = false; setSlideMode('none'); renderChrome(); };

// ---------- marking mode ----------
export function enterMarking() {
  if (!doc.words.length) { status('Önce bir metin yükle', { ms: 2500 }); return; }
  if (state.editing) leaveEdit();
  state.marking = true;
  renderChrome();
}

export function leaveMarking() {
  state.marking = false;
  const ren = document.querySelector('#follow .sbadge input');
  if (ren) ren.blur();
  renderChrome();
  computeSlides();
  scheduleScroll(true);
  status(doc.slides.length ? `${doc.slides.length} slayt kaydedildi` : 'Slayt işareti yok', { info: true, ms: 2500 });
}

// Switch to manual marks only when the user actually changes something, starting
// from the slides that exist now (just opening marking mode keeps '#'-heading slides).
function ensureManual() {
  if (doc.slideInfo && doc.slideInfo.mode === 'manual') return;
  doc.slideInfo = { hash: hash(state.script), mode: 'manual', marks: doc.slides.map((s) => ({ w: s.w, name: s.head ? '' : s.name })) };
}

function toggleMark(wi) {
  ensureManual();
  const marks = doc.slideInfo.marks;
  const at = marks.findIndex((m) => m.w === wi);
  if (at >= 0) marks.splice(at, 1); else marks.push({ w: wi, name: '' });
  saveSlideInfo();
  computeSlides();
}

function renameSlide(si, badge) {
  const s = doc.slides[si];
  if (!s || badge.querySelector('input')) return;
  const input = document.createElement('input');
  input.value = s.name || '';
  input.placeholder = 'slayt adı';
  badge.textContent = `S${si + 1}`;
  badge.appendChild(input);
  input.focus();
  let finished = false;
  const done = (save) => {
    if (finished) return;
    finished = true;
    if (save) {
      ensureManual();
      const m = doc.slideInfo.marks.find((x) => x.w === s.w);
      if (m) m.name = input.value.trim();
      saveSlideInfo();
    }
    computeSlides();
  };
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') done(true);
    else if (e.key === 'Escape') done(false);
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
    if (badge) { toggleMark(doc.slides[+badge.dataset.s].w); return; }
    if (word) toggleMark(+word.dataset.i);
    return;
  }
  if (badge) { gotoSlide(+badge.dataset.s + 1); return; }
  if (head) {
    const h = doc.heads.find((x) => x.el === head);
    if (h && h.w < doc.words.length) jumpTo(h.w);
    return;
  }
  if (word) { jumpTo(+word.dataset.i); status('Buradan devam', { info: true, ms: 1200 }); }
});

$('follow').addEventListener('contextmenu', (e) => {
  const badge = e.target.closest('.sbadge');
  if (!badge || !state.marking) return;
  e.preventDefault();
  renameSlide(+badge.dataset.s, badge);
});
