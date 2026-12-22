import { api, $, store, state } from './state.mjs';
import { status } from './chrome.mjs';
import { scheduleScroll } from './scroll-controller.mjs';
import { syncViewControls } from './settings.mjs';

export function applyView() {
  const root = document.documentElement.style;
  root.setProperty('--fs', state.fontSize + 'px');
  root.setProperty('--lh', String(state.lineHeight));
  root.setProperty('--col', state.col >= 80 ? '100%' : state.col + 'ch');
  store.set('col', String(state.col));
  $('follow').dataset.read = state.readStyle;
  store.set('fontSize', String(state.fontSize));
  store.set('lineHeight', String(state.lineHeight));
  store.set('readStyle', state.readStyle);
  store.set('focusPos', state.focusPos);
  store.set('marker', state.marker);
  scheduleScroll(true);
  saveProfileSoon();
}

// ---------- Oturarak / Ayakta profiles ----------
const PROFILE_LABEL = { sit: 'OTURARAK', stand: 'AYAKTA' };
const PROFILE_DEFAULTS = {
  sit: null, // first use: take the current settings
  stand: { fontSize: 44, lineHeight: 1.6, col: 26, focusPos: 'top' },
};
let profiles = (() => { try { return JSON.parse(store.get('profiles', '{}')) || {}; } catch { return {}; } })();
const viewSnapshot = () => ({ fontSize: state.fontSize, lineHeight: state.lineHeight, col: state.col, focusPos: state.focusPos });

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
  const b = $('profileBadge');
  b.textContent = PROFILE_LABEL[state.profile] || '';
  b.classList.toggle('on', !!state.profile);
  $('profSit').classList.toggle('on', state.profile === 'sit');
  $('profStand').classList.toggle('on', state.profile === 'stand');
}

export async function switchProfile(name) {
  if (!PROFILE_LABEL[name]) return;
  // keep the outgoing profile's look and window position
  if (state.profile) {
    profiles[state.profile] = { ...(profiles[state.profile] || {}), ...viewSnapshot(), bounds: await api.win.getBounds() };
  } else if (!profiles.sit) {
    // the look from before profiles existed is the sitting look
    profiles.sit = { ...viewSnapshot(), bounds: await api.win.getBounds() };
  }
  const p = profiles[name] || PROFILE_DEFAULTS[name] || viewSnapshot();
  state.profile = name;
  store.set('profile', name);
  if (p.fontSize) state.fontSize = p.fontSize;
  if (p.lineHeight) state.lineHeight = p.lineHeight;
  if (p.col) state.col = p.col;
  if (p.focusPos) state.focusPos = p.focusPos;
  profiles[name] = { ...p };
  store.set('profiles', JSON.stringify(profiles));
  applyView();
  syncViewControls();
  renderProfile();
  if (p.bounds) await api.win.setBounds(p.bounds);
  else if (name === 'stand') await placeUnderCamera();
  status(`Profil: ${name === 'sit' ? 'Oturarak' : 'Ayakta'}`, { info: true, ms: 1500 });
}

// Narrow strip at the very top centre of the current screen, right under the camera.
export async function placeUnderCamera() {
  const probe = document.createElement('span');
  probe.style.cssText = 'position:absolute;visibility:hidden;white-space:pre;font-size:' + state.fontSize + 'px';
  probe.textContent = '0'.repeat(20);
  document.body.appendChild(probe);
  const ch = probe.getBoundingClientRect().width / 20;
  probe.remove();
  const cols = state.col >= 80 ? 80 : state.col;
  const width = Math.round(cols * ch + 80);
  const height = Math.round(Math.max(220, window.screen.availHeight * 0.3));
  await api.win.underCamera(width, height);
  if (state.profile) {
    profiles[state.profile] = { ...(profiles[state.profile] || {}), ...viewSnapshot(), bounds: await api.win.getBounds() };
    store.set('profiles', JSON.stringify(profiles));
  }
  scheduleScroll(true);
}
