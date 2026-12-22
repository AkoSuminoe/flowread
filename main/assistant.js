const AnthropicModule = require('@anthropic-ai/sdk');
const { send } = require('./context');

const Anthropic = AnthropicModule.default || AnthropicModule;
const CLAUDE_MODEL = process.env.CLAUDE_MODEL || 'claude-sonnet-5-5';

const SYSTEM_PROMPT = [
  'You help a presenter answer questions live, during a talk or meeting.',
  'You receive the most recent lines of a speech transcript. Find the latest question in it and answer it.',
  'Reply with at most 4 very short bullet points (start each with "- "), each one a phrase the presenter can say out loud.',
  'No preamble, no headings, no closing remarks. Answer in the same language as the question.',
  'If the transcript has no clear question, give 1-2 bullets with the most useful thing to say next.',
].join(' ');

let anthropic = null;
let askSeq = 0;
let currentStream = null;

function initAssistant() {
  if (process.env.ANTHROPIC_API_KEY) {
    anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  }
}

const hasAssistant = () => !!anthropic;

async function ask(lines) {
  const id = ++askSeq;
  if (currentStream) {
    try { currentStream.abort(); } catch { /* ignore */ }
    currentStream = null;
  }
  if (!anthropic) {
    send('claude:event', { id, type: 'error', message: 'ANTHROPIC_API_KEY missing in .env' });
    return;
  }
  const transcript = (Array.isArray(lines) ? lines : [])
    .map((l) => String(l).trim())
    .filter(Boolean)
    .slice(-12)
    .join('\n');
  if (!transcript) {
    send('claude:event', { id, type: 'error', message: 'Transcript is empty' });
    return;
  }

  send('claude:event', { id, type: 'start' });
  const stream = anthropic.messages.stream({
    model: CLAUDE_MODEL,
    max_tokens: 600,
    system: SYSTEM_PROMPT,
    messages: [{
      role: 'user',
      content: `Transcript (oldest first, most recent last):\n${transcript}`,
    }],
  });
  currentStream = stream;

  stream.on('text', (delta) => {
    if (id === askSeq) send('claude:event', { id, type: 'delta', text: delta });
  });

  try {
    await stream.finalMessage();
    if (id === askSeq) send('claude:event', { id, type: 'done' });
  } catch (err) {
    if (id === askSeq) send('claude:event', { id, type: 'error', message: err.message || String(err) });
  } finally {
    if (currentStream === stream) currentStream = null;
  }
}

function abortAssistant() {
  if (currentStream) { try { currentStream.abort(); } catch { /* ignore */ } }
}

module.exports = { CLAUDE_MODEL, initAssistant, hasAssistant, ask, abortAssistant };
