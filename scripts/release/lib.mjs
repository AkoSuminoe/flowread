import manifest from '../../main/updater/manifest.js';

export function nextVersion(current, choice) {
  const [major, minor, patch, beta] = manifest.parseVersion(current);
  const stable = [major, minor, patch].join('.');
  switch (choice) {
    case 'patch': return stable === current ? [major, minor, patch + 1].join('.') : stable;
    case 'minor': return stable !== current && patch === 0 ? stable : [major, minor + 1, 0].join('.');
    case 'major': return stable !== current && minor === 0 && patch === 0 ? stable : [major + 1, 0, 0].join('.');
    case 'beta': return stable === current ? nextVersion(current, 'minor') + '-beta.1' : stable + '-beta.' + (beta + 1);
    default: throw new Error('Choose patch, minor, major or beta.');
  }
}

function sections(text) {
  const headings = [...text.matchAll(/^## ([^\n\r]+)\r?$/gm)];
  return headings.map((m, i) => ({
    title: m[1], start: m.index, end: headings[i + 1]?.index ?? text.length,
    notes: text.slice(m.index + m[0].length, headings[i + 1]?.index).trim(),
  }));
}

export function releaseNotes(text, version) {
  manifest.parseVersion(version);
  const prefix = version + ' - ';
  const matches = sections(text).filter(s => s.title.startsWith(prefix));
  const date = matches[0]?.title.slice(prefix.length);
  if (matches.length !== 1 || !matches[0].notes || !/^\d{4}-\d\d-\d\d$/.test(date)
    || new Date(date).toISOString().slice(0, 10) !== date) {
    throw new Error('Expected one dated changelog section with notes for ' + version);
  }
  return { date, notes: matches[0].notes };
}

export function moveUnreleased(text, version, date, draft = '') {
  manifest.parseVersion(version);
  const all = sections(text);
  const pending = all.filter(s => s.title === 'Unreleased');
  if (pending.length !== 1) throw new Error('Expected one Unreleased heading.');
  const { start, end, notes } = pending[0];
  if (all.some(s => s.title.startsWith(version + ' - '))) {
    releaseNotes(text, version);
    if (notes) throw new Error('Move the pending notes into the existing release section first.');
    return text;
  }
  const body = notes || draft.trim();
  if (!body) throw Object.assign(new Error('Add release notes under Unreleased.'), { code: 'EMPTY_NOTES' });
  const nl = text.includes('\r\n') ? '\r\n' : '\n';
  const section = ['## Unreleased', '', '## ' + version + ' - ' + date, '', body, ''].join(nl);
  const result = text.slice(0, start) + section + (end < text.length ? nl : '') + text.slice(end);
  releaseNotes(result, version);
  return result;
}

// Download links and file names in the README always name the newest stable release.
export function linkDownloads(text, version) {
  if (version.includes('-')) return text;
  return text.replace(/(releases\/download\/v|FlowRead-(?:Setup|Portable)-)\d+\.\d+\.\d+(?=[/.])/g, '$1' + version);
}

// A stable release has to be newer than every stable one before it. A beta never becomes "latest".
export function newestStable(tag, published) {
  const stable = tags => tags.filter(t => /^v\d+\.\d+\.\d+$/.test(t));
  if (!stable([tag]).length) return true;
  return stable(published).every(t => t.slice(1).localeCompare(tag.slice(1), 'en', { numeric: true }) < 0);
}
