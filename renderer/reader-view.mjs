import { $, state, doc } from './state.mjs';
import { parseScript } from './script-parser.mjs';
import { computeSlides } from './slides.mjs';
import { scheduleScroll } from './scroll-controller.mjs';

export function renderScript() {
  const root = $('follow');
  root.textContent = '';
  const parsed = parseScript(state.script);
  Object.assign(doc, { words: parsed.words, heads: parsed.heads, paras: parsed.paras, sentences: parsed.sentences });
  const marker = document.createElement('div');
  marker.id = 'lineMarker';
  root.appendChild(marker);
  if (!parsed.words.length && !parsed.heads.length) {
    const p = document.createElement('div');
    p.className = 'empty';
    p.textContent = 'No script yet. Open settings to load a file, or paste your text in the editor.';
    root.appendChild(p);
    computeSlides();
    return;
  }
  const frag = document.createDocumentFragment();
  let head = 0;
  for (const b of parsed.blocks) {
    if (b.type === 'heading') {
      const div = document.createElement('div');
      div.className = 'slide-head';
      div.textContent = b.title;
      doc.heads[head++].el = div;
      frag.appendChild(div);
      continue;
    }
    if (b.type === 'line') {
      for (const part of b.parts) {
        if (part.w === undefined) { frag.appendChild(document.createTextNode(part.text)); continue; }
        const span = document.createElement('span');
        span.className = doc.words[part.w].key ? 'w key' : 'w';
        span.textContent = part.text;
        span.dataset.i = String(part.w);
        doc.words[part.w].el = span;
        frag.appendChild(span);
      }
    }
    frag.appendChild(document.createElement('br'));
  }
  root.appendChild(frag);
  paint(0, doc.words.length);
  computeSlides();
  scheduleScroll(true);
}

export function paint(prev, next) {
  for (let i = Math.min(prev, next); i <= Math.max(prev, next); i++) {
    const w = doc.words[i];
    if (!w) continue;
    w.el.classList.toggle('read', i < doc.pointer);
    w.el.classList.toggle('cur', i === doc.pointer);
  }
}

export function wordBox(i) {
  const el = doc.words[i].el;
  return { top: el.offsetTop, height: el.offsetHeight };
}
