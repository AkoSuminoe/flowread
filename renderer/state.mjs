export const api = window.overlay;
export const $ = (id) => document.getElementById(id);

// ---------- persisted state ----------
export const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* ignore */ } },
};

export const state = {
  mode: store.get('mode', 'follow'),       // 'follow' | 'assist'
  source: store.get('source', 'mic'),      // 'mic' | 'system'
  micId: store.get('micId', ''),
  editing: false,
  panel: null,                             // 'settings' | null
  marking: false,
  choice: false,
  capturing: null,                         // action id being recorded
  script: store.get('script', ''),
  fontSize: parseInt(store.get('fontSize', '26'), 10) || 26,
  lineHeight: parseFloat(store.get('lineHeight', '1.7')) || 1.7,
  readStyle: store.get('readStyle', 'dim'),
  focusPos: store.get('focusPos', 'center'),
  col: parseInt(store.get('col', '34'), 10) || 34,
  profile: store.get('profile', ''),      // '' | 'sit' | 'stand'
  marker: store.get('marker', 'on'),
};

// Shared script/reading state. Mutable fields live here so modules never copy them.
export const doc = {
  words: [],      // [{ el, n, raw }] matchable words only
  heads: [],      // '#' lines: [{ el, title, w }]  (w = index of the next word)
  paras: [],      // word index where each paragraph starts
  slides: [],     // [{ w, name, head? }]
  pointer: 0,     // index of the current (next expected) word
  consumed: 0,    // tokens of the current utterance already processed
  // saved with the script: { hash, mode: 'auto'|'para'|'manual'|'none', marks: [{w,name}] }
  slideInfo: (() => { try { return JSON.parse(store.get('slides', 'null')); } catch { return null; } })(),
};
