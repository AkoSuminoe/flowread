import { api, $, state, doc } from './state.mjs';
import { syncInteractive, renderChrome } from './chrome.mjs';
import { leaveMarking } from './slides.mjs';
import { leaveEdit } from './editor.mjs';
import { closeSettings } from './settings.mjs';

export const ACTION_LABELS = {
  'toggle-visible': 'Pencereyi gizle / göster',
  'toggle-mode': 'Mod değiştir (Takip ↔ Asistan)',
  'toggle-edit': 'Metni düzenle / kaydet',
  settings: 'Ayarlar',
  'slide-next': 'Sonraki slayt',
  'slide-prev': 'Bu slaydın başı / önceki slayt',
  'slide-jump': 'Slayt numarasıyla atla (sonra numara yaz)',
  'mark-mode': 'Slayt işaretleme modu',
  reset: 'Metnin başına dön',
  'nudge-back': '5 kelime geri',
  'nudge-fwd': '5 kelime ileri',
  'font-up': 'Yazıyı büyüt',
  'font-down': 'Yazıyı küçült',
  ghost: 'Ghost (tıklamalar arkaya geçer)',
  'opacity-down': 'Opaklık azalt',
  'opacity-up': 'Opaklık artır',
  ask: "Claude'a şimdi sor",
  'toggle-source': 'Ses kaynağı (mikrofon ↔ sistem)',
  clear: 'Transkripti temizle',
  'scroll-up': 'Yukarı kaydır',
  'scroll-down': 'Aşağı kaydır',
  'under-camera': 'Kameranın altına yerleştir',
  'profile-toggle': 'Oturarak ↔ Ayakta',
  quit: 'Çıkış',
};
const KEY_LABELS = {
  CommandOrControl: 'Ctrl', CmdOrCtrl: 'Ctrl', Control: 'Ctrl', Super: 'Win', Meta: 'Win',
  Plus: '+', Left: '←', Right: '→', Up: '↑', Down: '↓', Space: 'Boşluk',
  Mouse1: 'Sol tık', Mouse2: 'Sağ tık', Mouse3: 'Orta tık', Mouse4: 'Yan tuş (geri)', Mouse5: 'Yan tuş (ileri)',
  numadd: 'Num+', numsub: 'Num−', nummult: 'Num*', numdiv: 'Num/', numdec: 'Num.',
};
const accelLabel = (a) => (a ? a.split('+').map((p) => KEY_LABELS[p] || p.replace(/^num(\d)$/, 'Num$1')).join(' + ') : '—');

export let bindInfo = null;
let bindMsg = { id: null, text: '', info: false };
export function clearBindMsg() { bindMsg = { id: null, text: '' }; }

export async function refreshBindings(info) {
  bindInfo = info || await api.bindings.get();
  renderBindings();
  renderHint();
}

function renderHint() {
  if (!bindInfo) return;
  const v = bindInfo.values;
  const parts = [];
  if (v.settings) parts.push(`Ayarlar ${accelLabel(v.settings)}`);
  if (v['slide-jump']) parts.push(`Slayt ${accelLabel(v['slide-jump'])}`);
  $('hint').textContent = parts.join(' · ');
  const fails = bindInfo.failures.filter((id) => v[id]);
  $('bindNote').textContent =
    'Değiştir’e bas, sonra istediğin tuş kombinasyonuna ya da mouse tuşuna bas (Esc iptal, Backspace boşaltır). ' +
    'Klavyede en az bir Ctrl/Alt/Shift/Win gerekir (F1–F24 ve Num tuşları hariç). Sol/sağ tık tek başına atanamaz; orta tık ve yan tuşlar atanabilir.' +
    (bindInfo.mouseAvailable ? '' : ` Mouse kısayolları şu an çalışmıyor: ${bindInfo.mouseError || ''}`) +
    (fails.length ? ` Kırmızı olanlar başka bir uygulamada kullanılıyor.` : '');
}

function bindRow(list, id, label, sub) {
  const v = bindInfo.values[id] || null;
  const lbl = document.createElement('div');
  lbl.className = 'lbl';
  lbl.textContent = label;
  lbl.title = label;
  const k = document.createElement('kbd');
  if (state.capturing === id) { k.className = 'capture'; k.textContent = 'Tuşa bas…'; }
  else {
    k.textContent = accelLabel(v);
    if (!v) k.classList.add('none');
    if (v && bindInfo.failures.includes(id)) { k.classList.add('fail'); k.title = 'Kaydedilemedi: başka bir uygulama kullanıyor olabilir'; }
  }
  const keys = document.createElement('div');
  keys.className = 'keys';
  const ch = document.createElement('button');
  ch.className = 'btn small';
  ch.textContent = state.capturing === id ? 'İptal' : 'Değiştir';
  ch.onclick = () => (state.capturing === id ? stopCapture() : startCapture(id));
  keys.appendChild(ch);
  const def = bindInfo.defaults[id];
  if (def !== undefined && def !== v) {
    const r = document.createElement('button');
    r.className = 'btn small';
    r.textContent = '↺';
    r.title = 'Varsayılan: ' + accelLabel(def);
    r.onclick = () => setBinding(id, '__default__');
    keys.appendChild(r);
  } else if (def === undefined && v) {
    const r = document.createElement('button');
    r.className = 'btn small';
    r.textContent = '✕';
    r.title = 'Kaldır';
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
  ['Slaytlar', ['slide-next', 'slide-prev', 'slide-jump', 'mark-mode']],
  ['Metin takibi', ['reset', 'nudge-back', 'nudge-fwd', 'scroll-up', 'scroll-down', 'toggle-edit', 'toggle-mode']],
  ['Pencere ve görünüm', ['settings', 'profile-toggle', 'under-camera', 'toggle-visible', 'ghost', 'font-up', 'font-down', 'opacity-down', 'opacity-up']],
  ['Ses ve asistan', ['toggle-source', 'ask', 'clear', 'quit']],
];

function renderBindings() {
  const list = $('bindList');
  list.textContent = '';
  const group = (title) => {
    const h = document.createElement('div');
    h.className = 'bgroup';
    h.textContent = title;
    list.appendChild(h);
  };
  const shown = new Set();
  for (const [title, ids] of BIND_GROUPS) {
    group(title);
    for (const id of ids) { if (bindInfo.order.includes(id)) { bindRow(list, id, ACTION_LABELS[id] || id); shown.add(id); } }
  }
  const rest = bindInfo.order.filter((id) => !shown.has(id));
  if (rest.length) { group('Diğer'); rest.forEach((id) => bindRow(list, id, ACTION_LABELS[id] || id)); }
  if (doc.slides.length) {
    group('Belirli bir slayta git (isteğe bağlı)');
    doc.slides.forEach((s, i) => {
      const name = s.name ? ` · ${s.name}` : (s.head ? ` · ${s.head.title.replace(/^\d+\s*·\s*/, '').replace(/\s*·\s*~.*$/, '')}` : '');
      bindRow(list, `goto-slide:${i + 1}`, `Slayt ${i + 1}${name}`, true);
    });
  }
}

async function setBinding(id, accel) {
  const r = await api.bindings.set(id, accel);
  if (!r.ok) {
    const other = r.conflictWith ? (ACTION_LABELS[r.conflictWith] || r.conflictWith.replace('goto-slide:', 'Slayt ')) : '';
    bindMsg = { id, text: r.conflictWith ? `Bu tuş zaten “${other}” için atanmış. Önce onu değiştir ya da başka tuş seç.` : (r.error || 'Atanamadı'), info: false };
    await refreshBindings();
    return false;
  }
  bindMsg = { id: null, text: '' };
  await refreshBindings(r.info);
  return true;
}

async function startCapture(id) {
  state.capturing = id;
  bindMsg = { id, text: 'Tuş kombinasyonuna ya da mouse tuşuna bas… (Esc iptal, Backspace boşaltır)', info: true };
  syncInteractive();
  await refreshBindings(await api.bindings.capture(true));
}

export async function stopCapture() {
  state.capturing = null;
  if (bindMsg.info) bindMsg = { id: null, text: '' };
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
  if (!key) { bindMsg = { id, text: 'Bu tuş desteklenmiyor, başka bir tuş dene.', info: false }; renderBindings(); return; }
  const free = /^(F\d{1,2}|num.*|Media.*)$/.test(key);
  if (!m.length && !free) {
    bindMsg = { id, text: 'Tek tuş her yerde yazmayı engeller: Ctrl/Alt/Shift/Win ile birlikte bas (F1–F24 ve Num tuşları tek başına olur).', info: false };
    renderBindings();
    return;
  }
  finishCapture(id, [...m, key].join('+'));
}

function onCaptureMouse(e) {
  if (!state.capturing) return;
  if (e.target.closest && e.target.closest('#bindList button')) return; // let “İptal” work
  e.preventDefault();
  e.stopPropagation();
  const btn = [1, 3, 2, 4, 5][e.button];
  if (!btn) return;
  const m = mods(e);
  const id = state.capturing;
  if ((btn === 1 || btn === 2) && !m.length) {
    bindMsg = { id, text: 'Sol/sağ tık tek başına atanamaz (slayt tıklamaların bozulur). Orta tık, yan tuşlar ya da Ctrl+tık kullan.', info: false };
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

window.addEventListener('keydown', (e) => {
  if (state.capturing) { onCaptureKey(e); return; }
  if (e.key !== 'Escape') return;
  if (e.target.closest && e.target.closest('.sbadge')) return; // renaming a slide
  if (state.marking) { e.preventDefault(); leaveMarking(); }
  else if (state.choice) { state.choice = false; renderChrome(); }
  else if (state.panel) { e.preventDefault(); closeSettings(); }
  else if (state.editing) { e.preventDefault(); leaveEdit(); }
}, true);
window.addEventListener('mousedown', onCaptureMouse, true);
window.addEventListener('auxclick', (e) => { if (state.capturing) e.preventDefault(); }, true);
window.addEventListener('contextmenu', (e) => { if (state.capturing) e.preventDefault(); }, true);
