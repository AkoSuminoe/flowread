import { $ } from './state.mjs';

// Scaffold.
export function initControls() {}
export function showJumpDigits(text) {
  const b = $('jumpBadge');
  b.classList.toggle('on', text !== null);
  b.textContent = text === null ? '' : `Slide ${text || '_'}`;
}
export function setWindowState({ ghost, opacity }) {
  $('ghostBadge').classList.toggle('on', !!ghost);
  $('setOpacity').value = Math.round(opacity * 100);
  $('outOpacity').textContent = Math.round(opacity * 100) + '%';
}
