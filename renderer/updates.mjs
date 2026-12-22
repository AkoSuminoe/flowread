import { api, $, state, on } from './state.mjs';
import { setIcon } from './icons.mjs';
import { renderChrome, expandWindow, restoreWindow } from './chrome.mjs';
import { createSelect } from './controls.mjs';
import { hasUnsavedText } from './editor.mjs';
import * as follow from './follow.mjs';

const DEFAULT_PREFS = {
  check: true,
  download: true,
  installOnQuit: true,
  notify: true,
  channel: 'stable',
};

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const ACTIVE_MOVE_REASONS = new Set(['speech', 'resync', 'timed', 'scroll']);
const ACTIVE_WINDOW_MS = 60_000;
const MB = 1024 * 1024;
const KB = 1024;

let initialized = false;
let fallbackVersion = '';
let currentStatus = null;
let selChannel = null;

let changelogLoaded = false;
let changelogText = '';
let changelogPromise = null;
let lastNotesKey = null;

let ghostActive = false;
let lastPlayback = { status: 'running', pacing: state.pacing, countdown: 0 };
let lastActiveMoveAt = 0;
let moveExpiryTimer = null;
let lastBusy = false;

let pendingWhatsNew = null;
let whatsNewShown = false;
let prevFocus = null;

// ---------- Formatting ----------
function formatLastCheck(ms) {
  if (!ms || !Number.isFinite(ms)) return 'Never';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return 'Never';
  const now = new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const time = `${hh}:${mm}`;
  if (d.getFullYear() === now.getFullYear()
    && d.getMonth() === now.getMonth()
    && d.getDate() === now.getDate()) {
    return `Today at ${time}`;
  }
  if (d.getFullYear() === now.getFullYear()) {
    return `${d.getDate()} ${MONTHS[d.getMonth()]} at ${time}`;
  }
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()} at ${time}`;
}

function formatSize(bytes) {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes >= MB) {
    const mb = bytes / MB;
    return mb >= 10 ? `${Math.round(mb)} MB` : `${mb.toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / KB))} KB`;
}

function formatProgress(progress) {
  if (!progress) return { percent: 0, label: '' };
  const total = Number(progress.total) || 0;
  const transferred = Math.max(0, Number(progress.transferred) || 0);
  let percent;
  if (Number.isFinite(progress.percent)) {
    percent = Math.round(Math.max(0, Math.min(100, progress.percent)));
  } else if (total > 0) {
    percent = Math.round(Math.max(0, Math.min(100, (transferred / total) * 100)));
  } else {
    percent = 0;
  }
  let label = `${percent}%`;
  if (total >= MB) {
    const totMb = total / MB;
    const trMb = transferred / MB;
    const fmt = (n) => (totMb >= 10 ? String(Math.round(n)) : n.toFixed(1));
    label = `${fmt(trMb)} of ${fmt(totMb)} MB`;
  } else if (total > 0) {
    label = `${Math.round(transferred / KB)} of ${Math.max(1, Math.round(total / KB))} KB`;
  }
  return { percent, label };
}

// ---------- Safe Markdown renderer (textContent only, no links, no innerHTML) ----------
function appendInline(parent, text) {
  const re = /(`[^`\n]+`|\*\*[^*\n]+\*\*)/g;
  let last = 0;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) parent.appendChild(document.createTextNode(text.slice(last, m.index)));
    const tok = m[0];
    if (tok.startsWith('`')) {
      const code = document.createElement('code');
      code.textContent = tok.slice(1, -1);
      parent.appendChild(code);
    } else {
      const strong = document.createElement('strong');
      strong.textContent = tok.slice(2, -2);
      parent.appendChild(strong);
    }
    last = re.lastIndex;
  }
  if (last < text.length) parent.appendChild(document.createTextNode(text.slice(last)));
}

function renderMarkdown(container, raw) {
  if (!container) return;
  container.textContent = '';
  const text = String(raw || '').replace(/\r\n?/g, '\n').trim();
  if (!text) {
    const p = document.createElement('p');
    p.className = 'md-empty';
    p.textContent = 'No release notes available.';
    container.appendChild(p);
    return;
  }

  const lines = text.split('\n');
  let para = [];
  let list = null;

  const flushPara = () => {
    if (!para.length) return;
    const p = document.createElement('p');
    appendInline(p, para.join(' '));
    container.appendChild(p);
    para = [];
  };

  const flushList = () => {
    if (!list) return;
    container.appendChild(list);
    list = null;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flushPara();
      flushList();
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      flushPara();
      flushList();
      const h = document.createElement(heading[1].length <= 2 ? 'h4' : 'h5');
      appendInline(h, heading[2].trim());
      container.appendChild(h);
      continue;
    }
    const bullet = /^[-*•]\s+(.*)$/.exec(line);
    if (bullet) {
      flushPara();
      if (!list) list = document.createElement('ul');
      const li = document.createElement('li');
      appendInline(li, bullet[1].trim());
      list.appendChild(li);
      continue;
    }
    flushList();
    para.push(line);
  }
  flushPara();
  flushList();
}

// ---------- Pending update dot (settings buttons + Updates tab) ----------
function renderUpdateDot(st) {
  const supported = !!(st && st.supported !== false);
  const notify = !(st && st.prefs && st.prefs.notify === false);
  const ready = supported && notify && st.state === 'ready';
  const avail = supported && notify && (st.state === 'available' || st.state === 'downloading' || st.state === 'verifying');
  const failed = supported && notify && !!st.result && !st.result.ok;
  const showDot = ready || avail || failed;
  const news = ready ? 'update ready' : avail ? 'update available' : 'last update failed';
  const tip = showDot ? `Settings, ${news}` : 'Settings';
  const aria = showDot ? tip : 'Open settings';

  for (const id of ['gear', 'btnSettingsAssist']) {
    const btn = $(id);
    if (!btn) continue;
    btn.classList.toggle('has-update', showDot);
    btn.dataset.tip = tip;
    btn.setAttribute('aria-label', aria);
  }
  const tab = $('tab-updates');
  if (tab) {
    tab.classList.toggle('has-update', showDot);
    if (showDot) tab.setAttribute('aria-label', `Updates, ${news}`); else tab.removeAttribute('aria-label');
  }
}

// ---------- Action buttons & status rendering ----------
const ACTION_IDS = [
  'btnUpdCheck',
  'btnUpdDownload',
  'btnUpdCancel',
  'btnUpdInstall',
  'btnUpdReveal',
  'btnUpdRetry',
  'btnUpdManual',
];

function setActions(specs) {
  const map = new Map(specs.map((s) => [s.id, s]));
  const focused = document.activeElement;
  for (const id of ACTION_IDS) {
    const btn = $(id);
    if (!btn) continue;
    const spec = map.get(id);
    if (!spec) {
      btn.hidden = true;
      btn.disabled = false;
      btn.classList.remove('primary');
    } else {
      btn.hidden = false;
      btn.disabled = !!spec.disabled;
      btn.classList.toggle('primary', !!spec.primary);
    }
  }
  // Keep the keyboard here when the pressed button goes away.
  if (ACTION_IDS.includes(focused?.id) && (focused.hidden || focused.disabled)) {
    const next = specs.find((s) => !s.disabled);
    (next ? $(next.id) : $('updStatusText'))?.focus();
  }
}

function setProgressBar(visible, percent = 0, label = '') {
  const row = $('updProgressRow');
  const bar = $('updProgressBar');
  const fill = $('updProgressFill');
  const txt = $('updProgressText');
  if (!row || !bar || !fill || !txt) return;
  row.classList.toggle('is-hidden', !visible);
  if (visible) {
    row.removeAttribute('aria-hidden');
    bar.setAttribute('aria-valuenow', String(percent));
    if (label) bar.setAttribute('aria-valuetext', label);
    else bar.removeAttribute('aria-valuetext');
    fill.style.width = `${percent}%`;
    txt.textContent = label;
  } else {
    row.setAttribute('aria-hidden', 'true');
    bar.setAttribute('aria-valuenow', '0');
    bar.removeAttribute('aria-valuetext');
    fill.style.width = '0%';
    txt.textContent = '';
  }
}

function renderStatusRow(iconName, tone, text) {
  const ico = $('updStatusIcon');
  const el = $('updStatusText');
  if (ico) {
    setIcon(ico, iconName, { size: 16 });
    ico.dataset.tone = tone || 'neutral';
  }
  if (el) {
    el.dataset.tone = tone || 'neutral';
    if (el.textContent !== text) el.textContent = text;
  }
}

function renderStatusBlock(st) {
  const s = st.state || 'idle';
  const ver = st.currentVersion || fallbackVersion;
  const latest = st.latestVersion || '';
  const result = st.result || null;

  if (s === 'checking') {
    renderStatusRow('refresh', 'neutral', 'Checking for updates…');
    setProgressBar(false);
    setActions([{ id: 'btnUpdCheck', primary: false, disabled: true }]);
    return;
  }

  if (s === 'current') {
    if (result && result.ok) {
      const to = result.to || ver;
      renderStatusRow('checkCircle', 'ready', to ? `Updated to FlowRead ${to}. FlowRead is up to date.` : 'FlowRead is up to date.');
    } else if (result && !result.ok) {
      renderStatusRow('alert', 'error', result.message || 'The update could not be installed.');
    } else {
      renderStatusRow('checkCircle', 'neutral', 'FlowRead is up to date.');
    }
    setProgressBar(false);
    setActions([{ id: 'btnUpdCheck', primary: true }]);
    return;
  }

  if (s === 'available') {
    const sizeText = formatSize(st.size);
    const msg = latest
      ? (sizeText ? `FlowRead ${latest} is available (${sizeText}).` : `FlowRead ${latest} is available.`)
      : 'An update is available.';
    const manual = st.portable ? st.dataFallback : st.canInstall === false;
    renderStatusRow('download', 'neutral', manual ? `${msg} This copy cannot update itself.` : msg);
    setProgressBar(false);
    setActions([{ id: manual ? 'btnUpdManual' : 'btnUpdDownload', primary: true }]);
    return;
  }

  if (s === 'downloading') {
    const msg = latest ? `Downloading FlowRead ${latest}…` : 'Downloading update…';
    renderStatusRow('download', 'neutral', msg);
    const { percent, label } = formatProgress(st.progress);
    setProgressBar(true, percent, label);
    setActions([{ id: 'btnUpdCancel', primary: false }]);
    return;
  }

  if (s === 'verifying') {
    renderStatusRow('shield', 'neutral', 'Verifying download…');
    setProgressBar(true, 100, 'Verifying');
    setActions([]);
    return;
  }

  if (s === 'ready') {
    setProgressBar(false);
    if (st.portable) {
      const msg = latest
        ? `FlowRead ${latest} is downloaded. Close FlowRead and open the new file.`
        : 'Update downloaded. Close FlowRead and open the new file.';
      renderStatusRow('checkCircle', 'ready', msg);
      setActions([{ id: 'btnUpdReveal', primary: true }]);
    } else {
      const unsaved = hasUnsavedText();
      const problem = st.error?.message || (result && !result.ok && result.message);
      const base = problem || (latest ? `FlowRead ${latest} is ready to install.` : 'Update is ready to install.');
      const msg = unsaved ? `${base} Save or discard your script changes before restarting.` : base;
      renderStatusRow(problem ? 'alert' : 'checkCircle', problem ? 'error' : 'ready', msg);
      setActions([{ id: 'btnUpdInstall', primary: true, disabled: unsaved }]);
    }
    return;
  }

  if (s === 'installing') {
    renderStatusRow('refresh', 'neutral', 'Installing update… FlowRead will restart shortly.');
    setProgressBar(false);
    setActions([{ id: 'btnUpdInstall', primary: true, disabled: true }]);
    return;
  }

  if (s === 'failed') {
    const undone = result && !result.ok && st.error?.code === 'blocked';
    const reason = undone ? result.message : st.error?.message;
    const rawErr = reason ? String(reason).trim() : 'Could not complete the update.';
    const errSentence = /[.!?]$/.test(rawErr) ? rawErr : `${rawErr}.`;
    const stillWorks = ver ? `FlowRead ${ver} still works.` : 'This version of FlowRead still works.';
    renderStatusRow('alert', 'error', `${errSentence} ${stillWorks}`);
    setProgressBar(false);
    setActions([
      { id: 'btnUpdRetry', primary: true },
      { id: 'btnUpdManual', primary: false },
    ]);
    return;
  }

  if (s === 'offline') {
    renderStatusRow('offline', 'warn', navigator.onLine && st.error?.message
      ? st.error.message : 'You are offline. Connect to the internet to check for updates.');
    setProgressBar(false);
    setActions([{ id: 'btnUpdRetry', primary: true }]);
    return;
  }

  // idle (and fallback)
  setProgressBar(false);
  if (result && result.ok) {
    const to = result.to || ver;
    renderStatusRow('checkCircle', 'ready', to ? `Updated to FlowRead ${to}.` : 'FlowRead was updated.');
  } else if (result && !result.ok) {
    renderStatusRow('alert', 'error', result.message || 'The update could not be installed.');
  } else {
    renderStatusRow('refresh', 'neutral', 'Check for a newer version of FlowRead.');
  }
  setActions([{ id: 'btnUpdCheck', primary: true }]);
}

// ---------- Preferences ----------
function setSwitch(btnId, outId, checked) {
  const btn = $(btnId);
  const out = $(outId);
  if (btn) btn.setAttribute('aria-checked', checked ? 'true' : 'false');
  if (out) out.textContent = checked ? 'On' : 'Off';
}

function renderPrefs(st) {
  const prefs = { ...DEFAULT_PREFS, ...(st.prefs || {}) };
  const portable = !!st.portable;

  setSwitch('setUpdCheck', 'outUpdCheck', !!prefs.check);
  setSwitch('setUpdDownload', 'outUpdDownload', !!prefs.download);
  setSwitch('setUpdInstallOnQuit', 'outUpdInstallOnQuit', !!prefs.installOnQuit);
  setSwitch('setUpdNotify', 'outUpdNotify', !!prefs.notify);

  const dlField = $('fieldUpdDownload');
  const iqField = $('fieldUpdInstallOnQuit');
  const portNote = $('updPortableNote');
  const automatic = !portable && st.canInstall !== false;
  if (dlField) dlField.hidden = !automatic;
  if (iqField) iqField.hidden = !automatic;
  if (portNote) portNote.hidden = !portable || !!st.dataFallback;

  if (selChannel) {
    selChannel.setValue(prefs.channel === 'beta' ? 'beta' : 'stable');
  }
}

// ---------- Release notes / changelog ----------
function ensureChangelog() {
  if (changelogLoaded) return Promise.resolve(changelogText);
  if (!api || !api.updates || typeof api.updates.changelog !== 'function') {
    changelogLoaded = true;
    changelogText = '';
    return Promise.resolve('');
  }
  if (!changelogPromise) {
    changelogPromise = Promise.resolve(api.updates.changelog())
      .then((txt) => {
        changelogLoaded = true;
        changelogText = typeof txt === 'string' ? txt : '';
        return changelogText;
      })
      .catch(() => {
        changelogLoaded = true;
        changelogText = '';
        return '';
      });
  }
  return changelogPromise;
}

function renderNotes(st) {
  const hasReleaseNotes = Boolean(
    st && st.supported !== false
    && st.notes && String(st.notes).trim()
    && ['available', 'downloading', 'verifying', 'ready', 'installing', 'failed', 'offline'].includes(st.state)
  );
  const verEl = $('updNotesVer');
  if (hasReleaseNotes) {
    const key = `rel:${st.latestVersion || ''}:${st.notes}`;
    if (verEl) verEl.textContent = st.latestVersion ? `v${st.latestVersion}` : '';
    if (key !== lastNotesKey) {
      lastNotesKey = key;
      renderMarkdown($('updNotes'), st.notes);
    }
    return;
  }

  if (verEl) verEl.textContent = '';
  const showChangelog = (txt) => {
    // Re-check in case newer status arrived with release notes while changelog was loading.
    if (currentStatus && currentStatus.supported !== false
      && currentStatus.notes && String(currentStatus.notes).trim()
      && ['available', 'downloading', 'verifying', 'ready', 'installing', 'failed', 'offline'].includes(currentStatus.state)) {
      return;
    }
    const key = `log:${txt}`;
    if (key !== lastNotesKey) {
      lastNotesKey = key;
      renderMarkdown($('updNotes'), txt);
    }
  };

  if (changelogLoaded) showChangelog(changelogText);
  else ensureChangelog().then(showChangelog);
}

// ---------- Apply full UpdateStatus ----------
function applyStatus(st) {
  if (!st) return;
  currentStatus = st;
  const supported = st.supported !== false;
  const ver = st.currentVersion || fallbackVersion;

  const verEl = $('updVersion');
  if (verEl) verEl.textContent = ver || '—';

  const kindEl = $('updKind');
  if (kindEl) {
    if (supported) {
      kindEl.textContent = st.portable ? 'Portable' : 'Installed';
      kindEl.hidden = false;
    } else {
      kindEl.hidden = true;
      kindEl.textContent = '';
    }
  }

  const latestRow = $('updLatestRow');
  const lastCheckRow = $('updLastCheckRow');
  const statusWrap = $('updStatusWrap');
  const prefsGroup = $('updPrefsGroup');
  const unsupportedEl = $('updUnsupported');
  const fallbackEl = $('updDataFallback');

  if (latestRow) latestRow.hidden = !supported;
  if (lastCheckRow) lastCheckRow.hidden = !supported;
  if (statusWrap) statusWrap.hidden = !supported;
  if (prefsGroup) prefsGroup.hidden = !supported;
  if (unsupportedEl) unsupportedEl.hidden = supported;
  if (fallbackEl) fallbackEl.hidden = !st.dataFallback;

  if (supported) {
    const latestEl = $('updLatest');
    if (latestEl) {
      latestEl.textContent = st.latestVersion || (st.state === 'current' && ver ? ver : '—');
    }
    const lastCheckEl = $('updLastCheck');
    if (lastCheckEl) lastCheckEl.textContent = formatLastCheck(st.lastCheck);
    renderStatusBlock(st);
    renderPrefs(st);
  }

  renderNotes(st);
  renderUpdateDot(st);
}

// ---------- Busy reporting ----------
function hasRecentReadingMove() {
  return lastActiveMoveAt > 0 && (Date.now() - lastActiveMoveAt) < ACTIVE_WINDOW_MS;
}

function isActivelyReading() {
  if (lastPlayback.status === 'countdown') return true;
  if (lastPlayback.pacing === 'timed' && lastPlayback.status === 'running') return true;
  if (lastPlayback.pacing === 'voice' && lastPlayback.status === 'running' && hasRecentReadingMove()) return true;
  if (lastPlayback.pacing === 'scroll' && hasRecentReadingMove()) return true;
  return false;
}

function computeBusy() {
  if (hasRecentReadingMove()) return true;
  if (lastPlayback.status === 'countdown') return true;
  if (lastPlayback.pacing === 'timed' && lastPlayback.status === 'running') return true;
  if (hasUnsavedText()) return true;
  return false;
}

function updateBusy() {
  const next = computeBusy();
  if (next !== lastBusy) {
    lastBusy = next;
    if (api && api.updates && typeof api.updates.setBusy === 'function') {
      api.updates.setBusy(next);
    }
  }
}

// ---------- What's new dialog ----------
function getWhatsNewFocusables() {
  const root = $('whatsNew');
  if (!root || root.hidden) return [];
  return [...root.querySelectorAll('button:not([disabled]), [tabindex]:not([tabindex="-1"])')]
    .filter((el) => !el.hidden && el.offsetParent !== null);
}

function canShowWhatsNew() {
  if (!pendingWhatsNew || whatsNewShown) return false;
  if (ghostActive || isActivelyReading()) return false;
  if (state.editing || state.panel || state.marking || state.choice || state.capturing) return false;
  return true;
}

function openWhatsNew(wn) {
  const dialog = $('whatsNew');
  if (!dialog) return;
  whatsNewShown = true;
  pendingWhatsNew = null;
  prevFocus = document.activeElement;

  const title = $('whatsNewTitle');
  const ver = $('whatsNewVer');
  if (title) title.textContent = wn.version ? `What's new in FlowRead ${wn.version}` : "What's new";
  if (ver) ver.textContent = '';
  renderMarkdown($('whatsNewBody'), wn.notes);

  state.whatsNew = true;
  dialog.hidden = false;
  expandWindow();
  renderChrome();
  requestAnimationFrame(() => {
    const closeBtn = $('whatsNewClose');
    if (closeBtn && !dialog.hidden) closeBtn.focus();
  });
}

function dismissWhatsNew() {
  const dialog = $('whatsNew');
  if (!state.whatsNew) return;
  state.whatsNew = false;
  if (dialog) dialog.hidden = true;
  renderChrome();
  restoreWindow();
  if (api && api.updates && typeof api.updates.dismissWhatsNew === 'function') {
    Promise.resolve(api.updates.dismissWhatsNew()).catch(() => {});
  }
  const target = prevFocus;
  prevFocus = null;
  if (target && typeof target.focus === 'function' && document.contains(target)) {
    target.focus();
  }
}

function maybeShowWhatsNew() {
  if (canShowWhatsNew()) openWhatsNew(pendingWhatsNew);
}

function onWhatsNewKeydown(e) {
  if (!state.whatsNew) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    dismissWhatsNew();
    return;
  }
  if (e.key === 'Tab') {
    const items = getWhatsNewFocusables();
    if (!items.length) {
      e.preventDefault();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    const inside = $('whatsNew')?.contains(active);
    if (e.shiftKey) {
      if (!inside || active === first) {
        e.preventDefault();
        last.focus();
      }
    } else if (!inside || active === last) {
      e.preventDefault();
      first.focus();
    }
  }
}

window.addEventListener('keydown', onWhatsNewKeydown, true);

// ---------- Wire UI controls ----------
function wireControls() {
  const closeBtn = $('whatsNewClose');
  if (closeBtn) closeBtn.onclick = dismissWhatsNew;

  const chBtn = $('setUpdChannel');
  if (chBtn && !selChannel) {
    selChannel = createSelect(chBtn, {
      onChange: async (v) => {
        if (!api?.updates?.setPrefs) return;
        try {
          const next = await api.updates.setPrefs({ channel: v });
          if (next) applyStatus(next);
        } catch { /* ignore */ }
      },
    });
  }

  const wireSwitch = (id, key) => {
    const btn = $(id);
    if (!btn) return;
    btn.onclick = async () => {
      if (btn.disabled || !api?.updates?.setPrefs) return;
      const cur = currentStatus && currentStatus.prefs ? currentStatus.prefs[key] : DEFAULT_PREFS[key];
      try {
        const next = await api.updates.setPrefs({ [key]: !cur });
        if (next) applyStatus(next);
      } catch { /* ignore */ }
    };
  };

  wireSwitch('setUpdCheck', 'check');
  wireSwitch('setUpdDownload', 'download');
  wireSwitch('setUpdInstallOnQuit', 'installOnQuit');
  wireSwitch('setUpdNotify', 'notify');

  const bindAction = (id, fn) => {
    const btn = $(id);
    if (!btn) return;
    btn.onclick = async () => {
      if (btn.disabled) return;
      await fn();
    };
  };

  bindAction('btnUpdCheck', async () => {
    if (!api?.updates?.check) return;
    try {
      const next = await api.updates.check();
      if (next) applyStatus(next);
    } catch { /* ignore */ }
  });

  bindAction('btnUpdDownload', async () => {
    if (!api?.updates?.download) return;
    try {
      const next = await api.updates.download();
      if (next) applyStatus(next);
    } catch { /* ignore */ }
  });

  bindAction('btnUpdCancel', async () => {
    if (!api?.updates?.cancel) return;
    try {
      const next = await api.updates.cancel();
      if (next) applyStatus(next);
    } catch { /* ignore */ }
  });

  bindAction('btnUpdRetry', async () => {
    if (!api?.updates?.retry) return;
    try {
      const next = await api.updates.retry();
      if (next) applyStatus(next);
    } catch { /* ignore */ }
  });

  bindAction('btnUpdInstall', async () => {
    if (hasUnsavedText()) {
      if (currentStatus) renderStatusBlock(currentStatus);
      return;
    }
    if (!api?.updates?.install) return;
    try {
      const res = await api.updates.install();
      if (res && res.ok === false && res.error) {
        renderStatusRow('alert', 'error', res.error);
      }
    } catch { /* ignore */ }
  });

  bindAction('btnUpdReveal', async () => {
    if (!api?.updates?.reveal) return;
    try { await api.updates.reveal(); } catch { /* ignore */ }
  });

  bindAction('btnUpdManual', async () => {
    if (!api?.updates?.openReleases) return;
    try { await api.updates.openReleases(); } catch { /* ignore */ }
  });
}

// ---------- Public API ----------
export async function syncUpdates() {
  if (!api || !api.updates || typeof api.updates.get !== 'function') return;
  try {
    const st = await api.updates.get();
    if (st) applyStatus(st);
  } catch { /* ignore */ }
}

export async function initUpdates(cfg) {
  fallbackVersion = (cfg && cfg.version) ? String(cfg.version) : '';
  ghostActive = !!(cfg && cfg.ghost);
  lastPlayback = follow.getPlayback();

  if (!initialized) {
    initialized = true;
    wireControls();
  }

  if (!api || !api.updates) {
    applyStatus({
      supported: false,
      portable: false,
      canInstall: false,
      state: 'idle',
      currentVersion: fallbackVersion,
      latestVersion: null,
      date: null,
      size: null,
      notes: null,
      progress: null,
      lastCheck: null,
      error: null,
      result: null,
      prefs: { ...DEFAULT_PREFS },
      dataFallback: false,
    });
    return;
  }

  if (typeof api.updates.onStatus === 'function') {
    api.updates.onStatus((st) => applyStatus(st));
  }

  const onMoveExpiry = () => {
    const remaining = ACTIVE_WINDOW_MS - (Date.now() - lastActiveMoveAt);
    if (remaining > 0) {
      moveExpiryTimer = setTimeout(onMoveExpiry, remaining + 10);
      return;
    }
    moveExpiryTimer = null;
    updateBusy();
    maybeShowWhatsNew();
  };

  on('pointer', (ev) => {
    if (ev && ACTIVE_MOVE_REASONS.has(ev.reason)) {
      lastActiveMoveAt = Date.now();
      clearTimeout(moveExpiryTimer);
      moveExpiryTimer = setTimeout(onMoveExpiry, ACTIVE_WINDOW_MS + 10);
      updateBusy();
    }
  });

  on('playback', (pb) => {
    if (pb) lastPlayback = pb;
    updateBusy();
    maybeShowWhatsNew();
  });

  on('editor', () => {
    updateBusy();
    if (currentStatus && currentStatus.supported !== false && currentStatus.state === 'ready') {
      renderStatusBlock(currentStatus);
    }
    maybeShowWhatsNew();
  });

  on('ghost', (onNow) => {
    ghostActive = !!onNow;
    maybeShowWhatsNew();
  });

  on('chrome', maybeShowWhatsNew);
  on('view', maybeShowWhatsNew);

  updateBusy();
  await syncUpdates();

  if (typeof api.updates.whatsNew === 'function') {
    try {
      const wn = await api.updates.whatsNew();
      if (wn && (wn.version || wn.notes)) {
        pendingWhatsNew = wn;
        maybeShowWhatsNew();
      }
    } catch { /* ignore */ }
  }
}
