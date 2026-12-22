import { norm } from './script-parser.mjs';

const names = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
for (const [i, name] of 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ').entries())
  names[(i + 2) * 10] = name;
const contractions = new Map(Object.entries({
  "can't": 'can not', "won't": 'will not', "shan't": 'shall not', "let's": 'let us',
  "i'm": 'i am', "it's": 'it is', "that's": 'that is', "there's": 'there is',
  "he's": 'he is', "she's": 'she is', "what's": 'what is', "here's": 'here is',
}));

export function tokenize(text, groups) {
  const tokens = [];
  for (const wordText of text.split(/\s+/)) {
    const start = tokens.length;
    for (let part of wordText.replace(/[’‘]/g, "'").replace(/[İIı]/g, 'i').toLowerCase()
      .match(/\p{L}+\d{2,}|[\p{L}\p{M}]+(?:'[\p{L}]+)*|\p{N}+|%/gu) ?? []) {
      if (part === '%') part = 'percent';
      part = contractions.get(part) ?? part.replace(/n't$/, ' not').replace(/'re$/, ' are')
        .replace(/'ve$/, ' have').replace(/'ll$/, ' will').replace(/'d$/, ' would');
      for (const word of part.split(' ')) {
        const token = norm(word);
        if (/^[1-9]\d$/.test(token) && +token >= 20 && +token % 10)
          tokens.push(names[+token - +token % 10], names[+token % 10]);
        else if (token) tokens.push(/^\d{1,2}$/.test(token) ? names[token] ?? token : token);
      }
    }
    if (groups && tokens.length > start) groups.push(tokens.slice(start));
  }
  return tokens;
}

export function indexWords(words) {
  const tokens = [], owners = [], starts = [];
  words.forEach(({ raw, n }, i) => {
    starts.push(tokens.length);
    for (const token of tokenize(raw || n)) {
      tokens.push(token);
      owners.push(i);
    }
  });
  starts.push(tokens.length);
  owners.push(words.length);
  return { tokens, owners, starts };
}
