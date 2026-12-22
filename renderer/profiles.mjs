import { api, $, store, state, emit } from './state.mjs';
import { status } from './chrome.mjs';
import { scheduleScroll, readingRatio } from './scroll-controller.mjs';
import { syncViewControls } from './settings.mjs';

export function applyView() {
  const root = document.documentElement.style;
  root.setProperty('--fs', state.fontSize + 'px');
  root.setProperty('--fw', String(state.fontWeight));
  root.setProperty('--lh', String(state.lineHeight));
  root.setProperty('--col', state.col >= 80 ? '100%' : state.col + 'ch');
  root.setProperty('--text-opacity', String(state.textOpacity));
  root.setProperty('--reading-ratio', String(readingRatio()));

  const followEl = $('follow');
  if (followEl) {
    followEl.dataset.read = state.readStyle;
    followEl.dataset.highlight = state.highlight;
  }
  const stageEl = $('readerStage');
  if (stageEl) stageEl.dataset.ticks = state.marker;

  store.set('fontSize', String(state.fontSize));
  store.set('fontWeight', String(state.fontWeight));
  store.set('lineHeight', String(state.lineHeight));
  store.set('col', String(state.col));
  store.set('textOpacity', String(state.textOpacity));
  store.set('readStyle', state.readStyle);
  store.set('highlight', state.highlight);
  store.set('focusPos', state.focusPos);
  store.set('marker', state.marker);
  store.set('countdown', String(state.countdown));

  emit('view');
  scheduleScroll(true);
  saveProfileSoon();
}

// ---------- Sitting / Standing profiles ----------
const PROFILE_LABEL = { sit: 'Sitting', stand: 'Standing' };
const PROFILE_DEFAULTS = {
  sit: null,
  stand: { fontSize: 44, lineHeight: 1.6, col: 26, focusPos: 'top' },
};

let profiles = (() => {
  try { return JSON.parse(store.get('profiles', '{}')) || {}; } catch { return {}; }
})();

const viewSnapshot = () => ({
  fontSize: state.fontSize,
  fontWeight: state.fontWeight,
  lineHeight: state.lineHeight,
  col: state.col,
  focusPos: state.focusPos,
  textOpacity: state.textOpacity,
  highlight: state.highlight,
  readStyle: state.readStyle,
  marker: state.marker,
});

let profileTimer = null;
function saveProfileSoon() {
  if (!state.profile) return;
  clearTimeout(profileTimer);
  profileTimer = setTimeout(() => {
    profiles[state.profile] = { ...(profiles[state.profile] || {}), ...viewSnapshot() };
    store.set('profiles', JSON.stringify(profiles));
  }, 300);
}

export function renderProfile() {
  const sit = $('profSit');
  const stand = $('profStand');
  if (sit) {
    const on = state.profile === 'sit';
    sit.classList.toggle('on', on);
    sit.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  if (stand) {
    const on = state.profile === 'stand';
    stand.classList.toggle('on', on);
    stand.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
}

// Serialize profile switches so overlapping calls cannot mix window bounds.
let switchChain = Promise.resolve();
let requested = state.profile;

export function switchProfile(name) {
  if (!PROFILE_LABEL[name]) return switchChain;
  requested = name;
  switchChain = switchChain
    .then(() => runSwitchProfile(name))
    .catch(() => {});
  return switchChain;
}

// Toggles from the last requested profile: a queued switch has not updated state.profile yet.
export const toggleProfile = () => switchProfile(requested === 'stand' ? 'sit' : 'stand');

async function runSwitchProfile(name) {
  if (state.profile === name) return;
  const expanded = !!(state.panel || state.editing);

  if (state.profile) {
    const outgoing = { ...(profiles[state.profile] || {}), ...viewSnapshot() };
    if (!expanded) outgoing.bounds = await api.win.getBounds();
    profiles[state.profile] = outgoing;
  } else if (!profiles.sit) {
    const base = { ...viewSnapshot() };
    if (!expanded) base.bounds = await api.win.getBounds();
    profiles.sit = base;
  }

  const p = profiles[name] || PROFILE_DEFAULTS[name] || viewSnapshot();
  state.profile = name;
  store.set('profile', name);
  if (p.fontSize) state.fontSize = p.fontSize;
  if (p.fontWeight) state.fontWeight = p.fontWeight;
  if (p.lineHeight) state.lineHeight = p.lineHeight;
  if (p.col) state.col = p.col;
  if (p.focusPos) state.focusPos = p.focusPos;
  if (p.textOpacity) state.textOpacity = p.textOpacity;
  if (p.highlight) state.highlight = p.highlight;
  if (p.readStyle) state.readStyle = p.readStyle;
  if (p.marker) state.marker = p.marker;

  profiles[name] = { ...p };
  store.set('profiles', JSON.stringify(profiles));

  applyView();
  syncViewControls();
  renderProfile();

  if (!expanded) {
    if (p.bounds) await api.win.setBounds(p.bounds);
    else if (name === 'stand') await placeUnderCamera();
  }

  status(`Profile: ${PROFILE_LABEL[name]}`, { info: true, ms: 1500 });
}

export async function placeUnderCamera() {
  const probe = document.createElement('span');
  probe.style.cssText = 'position:absolute;visibility:hidden;white-space:pre;font-size:' + state.fontSize + 'px';
  probe.textContent = '0'.repeat(20);
  document.body.appendChild(probe);
  const ch = probe.getBoundingClientRect().width / 20;
  probe.remove();

  const cols = state.col >= 80 ? 80 : state.col;
  const width = Math.round(cols * ch + 112);
  const height = Math.round(Math.max(220, window.screen.availHeight * 0.3));
  await api.win.underCamera(width, height);

  if (state.profile && !state.panel && !state.editing) {
    profiles[state.profile] = { ...(profiles[state.profile] || {}), ...viewSnapshot(), bounds: await api.win.getBounds() };
    store.set('profiles', JSON.stringify(profiles));
  }
  scheduleScroll(true);
}
