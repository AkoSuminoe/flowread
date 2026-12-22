import { api, $, state, doc } from './state.mjs';
import { syncInteractive, renderChrome } from './chrome.mjs';
import { icon } from './icons.mjs';
import { leaveMarking, isRenamingSlide, cancelSlideRename } from './slides.mjs';
import { leaveEdit } from './editor.mjs';
import { closeSettings } from './settings.mjs';
import { updateGhostLabel, hasOpenSelect, closeOpenSelects } from './controls.mjs';

export const ACTION_LABELS = {
  'play-pause': 'Play or pause',
  countdown: 'Start countdown',
  'prev-sentence': 'Previous sentence',
  'next-sentence': 'Next sentence',
  'undo-jump': 'Undo jump',
  'toggle-pacing': 'Switch pacing (voice / timed / scroll)',
  'speed-down': 'Decrease timed speed',
  'speed-up': 'Increase timed speed',
  'toggle-visible': 'Show or hide window',
  'toggle-mode': 'Switch mode (teleprompter / assist)',
  'toggle-edit': 'Edit or save script',
  settings: 'Open settings',
  'slide-next': 'Next slide',
  'slide-prev': 'Current or previous slide',
  'slide-jump': 'Jump to slide number',
  'mark-mode': 'Slide marking mode',
  reset: 'Restart from beginning',
  'nudge-back': 'Back 5 words',
  'nudge-fwd': 'Forward 5 words',
  'font-up': 'Increase font size',
  'font-down': 'Decrease font size',
  ghost: 'Toggle click-through',
  'opacity-down': 'Decrease background opacity',
  'opacity-up': 'Increase background opacity',
  ask: 'Ask Claude now',
  'toggle-source': 'Switch audio source (mic / system)',
  clear: 'Clear transcript',
  'scroll-up': 'Scroll up',
  'scroll-down': 'Scroll down',
  'under-camera': 'Place under camera',
  'profile-toggle': 'Switch profile (Sitting / Standing)',
  quit: 'Quit FlowRead',
};

const KEY_LABELS = {
  CommandOrControl: 'Ctrl',
  CmdOrCtrl: 'Ctrl',
  Control: 'Ctrl',
  Super: 'Win',
  Meta: 'Win',
  Plus: '+',
  Left: '←',
  Right: '→',
  Up: '↑',
  Down: '↓',
  Space: 'Space',
  Mouse1: 'Left click',
  Mouse2: 'Right click',
  Mouse3: 'Middle click',
  Mouse4: 'Side button (back)',
  Mouse5: 'Side button (forward)',
  numadd: 'Num+',
  numsub: 'Num−',
  nummult: 'Num*',
  numdiv: 'Num/',
  numdec: 'Num.',
};

export const accelLabel = (a) => (
  a ? a.split('+').map((p) => KEY_LABELS[p] || p.replace(/^num(\d)$/, 'Num$1')).join(' + ') : 'Unassigned'
);

export let bindInfo = null;
let bindMsg = { id: null, text: '', info: false };

export function clearBindMsg() {
  bindMsg = { id: null, text: '', info: false };
}

export async function refreshBindings(info) {
  bindInfo = info || await api.bindings.get();
  renderBindings();
  renderBindNote();
  updateGhostLabel();
}

function renderBindNote() {
  if (!bindInfo) return;
  const v = bindInfo.values;
  const fails = bindInfo.failures.filter((id) => v[id]);
  const note = $('bindNote');
  if (!note) return;
  note.textContent =
    'Click Change, then press a key combination or mouse button (Esc cancels, Backspace clears). ' +
    'Keyboard shortcuts require Ctrl, Alt, Shift or Win except for F1–F24 and numpad keys. ' +
    'Middle and side mouse buttons can be bound alone.' +
    (bindInfo.mouseAvailable ? '' : ` Mouse shortcuts are currently unavailable${bindInfo.mouseError ? `: ${bindInfo.mouseError}` : ''}.`) +
    (fails.length ? ' Highlighted shortcuts are already used by another app.' : '');
}

function bindRow(list, id, label) {
  const v = bindInfo.values[id] || null;
  const lbl = document.createElement('div');
  lbl.className = 'lbl';
  lbl.textContent = label;

  const k = document.createElement('kbd');
  if (state.capturing === id) {
    k.className = 'capture';
    k.textContent = 'Press keys…';
  } else {
    k.textContent = accelLabel(v);
    if (!v) k.classList.add('none');
    if (v && bindInfo.failures.includes(id)) {
      k.classList.add('fail');
      k.dataset.tip = 'Could not register — another app may be using this shortcut';
    }
  }

  const keys = document.createElement('div');
  keys.className = 'keys';

  const ch = document.createElement('button');
  ch.type = 'button';
  ch.className = 'btn small';
  ch.textContent = state.capturing === id ? 'Cancel' : 'Change';
  ch.onclick = () => (state.capturing === id ? stopCapture() : startCapture(id));
  keys.appendChild(ch);

  const def = bindInfo.defaults[id];
  if (def !== undefined && def !== v) {
    const r = document.createElement('button');
    r.type = 'button';
    r.className = 'btn small';
    r.setAttribute('aria-label', `Reset ${label} to default`);
    r.dataset.tip = `Default: ${accelLabel(def)}`;
    r.appendChild(icon('reset', { size: 13 }));
    r.onclick = () => setBinding(id, '__default__');
    keys.appendChild(r);
  } else if (def === undefined && v) {
    const r = document.createElement('button');
    r.type = 'button';
    r.className = 'btn small';
    r.setAttribute('aria-label', `Remove ${label} shortcut`);
    r.dataset.tip = 'Remove shortcut';
    r.appendChild(icon('close', { size: 13 }));
    r.onclick = () => setBinding(id, null);
    keys.appendChild(r);
  }

  const row = document.createElement('div');
  row.className = 'brow';
  row.append(lbl, k, keys);
  list.appendChild(row);

  if (bindMsg.id === id && bindMsg.text) {
    const m = document.createElement('div');
    m.className = bindMsg.info ? 'bindmsg info' : 'bindmsg';
    m.textContent = bindMsg.text;
    list.appendChild(m);
  }
}

const BIND_GROUPS = [
  ['Playback', ['play-pause', 'countdown', 'prev-sentence', 'next-sentence', 'undo-jump', 'reset', 'nudge-back', 'nudge-fwd', 'toggle-pacing', 'speed-down', 'speed-up']],
  ['Slides', ['slide-next', 'slide-prev', 'slide-jump', 'mark-mode']],
  ['Window and view', ['settings', 'toggle-edit', 'toggle-mode', 'profile-toggle', 'under-camera', 'toggle-visible', 'ghost', 'font-up', 'font-down', 'opacity-down', 'opacity-up', 'scroll-up', 'scroll-down']],
  ['Audio and assist', ['toggle-source', 'ask', 'clear', 'quit']],
];

function renderBindings() {
  const list = $('bindList');
  if (!list || !bindInfo) return;
  list.textContent = '';

  const group = (title) => {
    const h = document.createElement('div');
    h.className = 'bgroup';
    h.textContent = title;
    list.appendChild(h);
  };

  const shown = new Set();
  for (const [title, ids] of BIND_GROUPS) {
    const present = ids.filter((id) => bindInfo.order.includes(id));
    if (!present.length) continue;
    group(title);
    for (const id of present) {
      bindRow(list, id, ACTION_LABELS[id] || id);
      shown.add(id);
    }
  }

  const rest = bindInfo.order.filter((id) => !shown.has(id));
  if (rest.length) {
    group('Other');
    rest.forEach((id) => bindRow(list, id, ACTION_LABELS[id] || id));
  }

  // Shortcuts for slides this script does not have still hold their keys: keep them removable.
  const beyond = Object.keys(bindInfo.values).filter((id) => bindInfo.values[id] && id.startsWith('goto-slide:') && +id.slice(11) > doc.slides.length).sort((a, b) => a.slice(11) - b.slice(11));
  if (doc.slides.length || beyond.length) {
    group('Jump to a specific slide');
    doc.slides.forEach((s, i) => {
      const name = s.name
        ? ` · ${s.name}`
        : (s.head ? ` · ${s.head.title.replace(/^\d+\s*·\s*/, '').replace(/\s*·\s*~.*$/, '')}` : '');
      bindRow(list, `goto-slide:${i + 1}`, `Slide ${i + 1}${name}`);
    });
    beyond.forEach((id) => bindRow(list, id, `Slide ${id.slice(11)} (not in this script)`));
  }
}

async function setBinding(id, accel) {
  const r = await api.bindings.set(id, accel);
  if (!r.ok) {
    const other = r.conflictWith
      ? (ACTION_LABELS[r.conflictWith] || r.conflictWith.replace('goto-slide:', 'Slide '))
      : '';
    bindMsg = {
      id,
      text: r.conflictWith
        ? `This shortcut is already assigned to “${other}”. Change that one first or pick another.`
        : (r.error || 'Could not assign shortcut.'),
      info: false,
    };
    await refreshBindings();
    return false;
  }
  bindMsg = { id: null, text: '', info: false };
  await refreshBindings(r.info);
  return true;
}

async function startCapture(id) {
  state.capturing = id;
  bindMsg = { id, text: 'Press a key combination or mouse button… (Esc cancels, Backspace clears)', info: true };
  syncInteractive();
  await refreshBindings(await api.bindings.capture(true));
}

export async function stopCapture() {
  state.capturing = null;
  if (bindMsg.info) bindMsg = { id: null, text: '', info: false };
  syncInteractive();
  await refreshBindings(await api.bindings.capture(false));
}

function mods(e) {
  const m = [];
  if (e.ctrlKey) m.push('Ctrl');
  if (e.altKey) m.push('Alt');
  if (e.shiftKey) m.push('Shift');
  if (e.metaKey) m.push('Super');
  return m;
}

const CODE_KEYS = {
  ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up', ArrowDown: 'Down',
  PageUp: 'PageUp', PageDown: 'PageDown', Home: 'Home', End: 'End', Insert: 'Insert', Delete: 'Delete',
  Space: 'Space', Enter: 'Enter', NumpadEnter: 'Enter', Tab: 'Tab', Backspace: 'Backspace',
  Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'",
  Comma: ',', Period: '.', Slash: '/', Backslash: '\\', Backquote: '`', IntlBackslash: '\\',
  NumpadAdd: 'numadd', NumpadSubtract: 'numsub', NumpadMultiply: 'nummult', NumpadDivide: 'numdiv', NumpadDecimal: 'numdec',
  MediaPlayPause: 'MediaPlayPause', MediaTrackNext: 'MediaNextTrack', MediaTrackPrevious: 'MediaPreviousTrack',
};

function codeToKey(code) {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (/^F\d{1,2}$/.test(code)) return code;
  if (/^Numpad\d$/.test(code)) return 'num' + code.slice(6);
  return CODE_KEYS[code] || null;
}

function onCaptureKey(e) {
  e.preventDefault();
  e.stopPropagation();
  if (['Control', 'Alt', 'Shift', 'Meta', 'AltGraph'].includes(e.key)) return;
  const m = mods(e);
  if (!m.length && e.code === 'Escape') { stopCapture(); return; }
  const id = state.capturing;
  if (!m.length && (e.code === 'Backspace' || e.code === 'Delete')) {
    state.capturing = null;
    api.bindings.capture(false).then(() => setBinding(id, null)).then(syncInteractive);
    return;
  }
  const key = codeToKey(e.code);
  if (!key) {
    bindMsg = { id, text: 'This key is not supported. Try another key.', info: false };
    renderBindings();
    return;
  }
  const free = /^(F\d{1,2}|num.*|Media.*)$/.test(key);
  if (!m.length && !free) {
    bindMsg = { id, text: 'A single key would block typing elsewhere. Combine it with Ctrl, Alt, Shift or Win (F1–F24 and numpad keys work alone).', info: false };
    renderBindings();
    return;
  }
  finishCapture(id, [...m, key].join('+'));
}

function onCaptureMouse(e) {
  if (!state.capturing) return;
  if (e.target.closest && e.target.closest('#bindList button')) return;
  e.preventDefault();
  e.stopPropagation();
  const btn = [1, 3, 2, 4, 5][e.button];
  if (!btn) return;
  const m = mods(e);
  const id = state.capturing;
  if ((btn === 1 || btn === 2) && !m.length) {
    bindMsg = { id, text: 'Left and right click cannot be bound alone. Use middle click, side buttons, or add Ctrl/Alt/Shift.', info: false };
    renderBindings();
    return;
  }
  finishCapture(id, [...m, `Mouse${btn}`].join('+'));
}

async function finishCapture(id, accel) {
  state.capturing = null;
  await api.bindings.capture(false);
  await setBinding(id, accel);
  syncInteractive();
}

// Escape priority order: capture, (open listbox), rename, choice, marking, settings, editor.
window.addEventListener('keydown', (e) => {
  if (state.capturing) { onCaptureKey(e); return; }
  if (e.key !== 'Escape') return;
  if (hasOpenSelect()) {
    e.preventDefault();
    e.stopPropagation();
    closeOpenSelects(null, true);
    return;
  }
  if (isRenamingSlide()) {
    e.preventDefault();
    e.stopPropagation();
    cancelSlideRename();
    return;
  }
  if (state.choice) {
    e.preventDefault();
    state.choice = false;
    renderChrome();
  } else if (state.marking) {
    e.preventDefault();
    leaveMarking();
  } else if (state.panel) {
    e.preventDefault();
    closeSettings();
  } else if (state.editing) {
    e.preventDefault();
    leaveEdit();
  }
}, true);

window.addEventListener('mousedown', onCaptureMouse, true);
window.addEventListener('auxclick', (e) => { if (state.capturing) e.preventDefault(); }, true);
window.addEventListener('contextmenu', (e) => { if (state.capturing) e.preventDefault(); }, true);
