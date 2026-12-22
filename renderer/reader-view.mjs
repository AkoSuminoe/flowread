import { $, state, doc } from './state.mjs';
import { norm } from './script-parser.mjs';
import { computeSlides, updateSlideLabel } from './slides.mjs';
import { resetTracker } from './tracker.mjs';
import { scheduleScroll } from './scroll-controller.mjs';

export function renderScript() {
  const root = $('follow');
  root.textContent = '';
  doc.words = []; doc.heads = []; doc.paras = [];
  const marker = document.createElement('div');
  marker.id = 'lineMarker';
  root.appendChild(marker);
  if (!state.script.trim()) {
    const p = document.createElement('div');
    p.className = 'empty';
    p.textContent = 'Henüz metin yok. Ayarlar (⚙) > “Hazır wattscale metnini yükle” ya da “Metni düzenle / yapıştır”.';
    root.appendChild(p);
    computeSlides();
    return;
  }
  const frag = document.createDocumentFragment();
  const lines = state.script.replace(/\r\n?/g, '\n').split('\n');
  let key = false;
  let blankBefore = true;
  lines.forEach((line, li) => {
    if (/^\s*#/.test(line)) {
      const div = document.createElement('div');
      div.className = 'slide-head';
      const title = line.replace(/^\s*#+\s*/, '').trim();
      div.textContent = title;
      doc.heads.push({ el: div, title, w: doc.words.length });
      frag.appendChild(div);
      blankBefore = true;
      key = false;
      return;
    }
    if (!line.trim()) {
      blankBefore = true;
      if (li < lines.length - 1) frag.appendChild(document.createElement('br'));
      return;
    }
    if (blankBefore) { doc.paras.push(doc.words.length); blankBefore = false; }
    for (const part of line.split(/(\s+)/)) {
      if (!part) continue;
      if (/^\s+$/.test(part)) { frag.appendChild(document.createTextNode(' ')); continue; }
      // '**' toggles keyword highlighting; a word is a keyword if any of its letters are inside **…**
      const segs = part.split('**');
      let isKey = false;
      segs.forEach((seg, si) => {
        if (si > 0) key = !key;
        if (key && norm(seg)) isKey = true;
      });
      const text = part.replace(/\*\*/g, '');
      const n = norm(text);
      if (!n) { if (text) frag.appendChild(document.createTextNode(text)); continue; }
      const span = document.createElement('span');
      span.className = isKey ? 'w key' : 'w';
      span.textContent = text;
      span.dataset.i = String(doc.words.length);
      doc.words.push({ el: span, n, raw: text });
      frag.appendChild(span);
    }
    frag.appendChild(document.createElement('br'));
    key = false;
  });
  root.appendChild(frag);
  doc.pointer = Math.min(doc.pointer, doc.words.length);
  doc.words.forEach((_, i) => paint(i));
  computeSlides();
  scheduleScroll(true);
}

function paint(i) {
  const w = doc.words[i];
  if (!w) return;
  w.el.classList.toggle('read', i < doc.pointer);
  w.el.classList.toggle('cur', i === doc.pointer);
}

export function setPointer(p) {
  p = Math.max(0, Math.min(doc.words.length, p));
  if (p === doc.pointer) { scheduleScroll(); return; }
  const old = doc.pointer;
  doc.pointer = p;
  const lo = Math.min(old, p), hi = Math.max(old, p);
  for (let i = lo; i <= hi; i++) paint(i);
  updateSlideLabel();
  scheduleScroll();
}

export function jumpTo(p) {
  doc.consumed = 0;
  resetTracker();
  setPointer(p);
  scheduleScroll(true);
}
