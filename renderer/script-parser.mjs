// Pure script parsing: no DOM, runs in Node tests.
// Word indices and hash() must stay identical to v1: saved slide marks depend on both.

// Turkish dotted/dotless i fold to plain "i" so scripts and recognition output compare equal.
export const norm = (w) => w.replace(/[İIı]/g, 'i').toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, '');

export function hash(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36) + ':' + s.length;
}

const ABBREVIATION = /^(?:e\.g|i\.e|etc|vs|dr|mr|mrs|ms|prof|no|fig|st)\.$/i;
const endsSentence = (raw) => /[.!?…]["'”’)\]]*$/.test(raw) && !ABBREVIATION.test(raw);

/**
 * @returns {{
 *   blocks: Array<{type:'heading', title:string, w:number} | {type:'line', parts:Array<{text:string, w?:number}>} | {type:'blank'}>,
 *   words: Array<{n:string, raw:string, key:boolean, s:number, p:number}>,   // s = sentence index, p = paragraph index
 *   heads: Array<{title:string, w:number}>,
 *   paras: number[],       // first word of each paragraph
 *   sentences: number[],   // first word of each sentence
 * }}
 */
export function parseScript(script) {
  const blocks = [], words = [], heads = [], paras = [], sentences = [];
  if (!script.trim()) return { blocks, words, heads, paras, sentences };
  let blankBefore = true;
  let newSentence = true;
  for (const line of script.replace(/\r\n?/g, '\n').split('\n')) {
    if (/^\s*#/.test(line)) {
      const title = line.replace(/^\s*#+\s*/, '').trim();
      heads.push({ title, w: words.length });
      blocks.push({ type: 'heading', title, w: words.length });
      blankBefore = newSentence = true;
      continue;
    }
    if (!line.trim()) { blocks.push({ type: 'blank' }); blankBefore = newSentence = true; continue; }
    if (blankBefore) { paras.push(words.length); blankBefore = false; }
    let key = false;
    const parts = [];
    for (const part of line.split(/(\s+)/)) {
      if (!part) continue;
      if (/^\s+$/.test(part)) { parts.push({ text: ' ' }); continue; }
      // '**' toggles keyword highlighting; a word is a keyword if any of its letters are inside **…**
      let isKey = false;
      part.split('**').forEach((seg, si) => {
        if (si > 0) key = !key;
        if (key && norm(seg)) isKey = true;
      });
      const text = part.replace(/\*\*/g, '');
      const n = norm(text);
      if (!n) { if (text) parts.push({ text }); continue; }
      if (newSentence) { sentences.push(words.length); newSentence = false; }
      parts.push({ text, w: words.length });
      words.push({ n, raw: text, key: isKey, s: sentences.length - 1, p: paras.length - 1 });
      if (endsSentence(text)) newSentence = true;
    }
    blocks.push({ type: 'line', parts });
  }
  return { blocks, words, heads, paras, sentences };
}
