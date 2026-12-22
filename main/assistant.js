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

const keys = require('./keys');
let askSeq = 0;
let currentStream = null;

const hasAssistant = () => keys.status().anthropic !== 'none';

// id comes from the renderer, so late events of an older question can be told apart.
async function ask(lines, id) {
  abortAssistant();
  const seq = askSeq;
  let stream;
  if (!hasAssistant()) {
    send('claude:event', { id, type: 'error', message: 'Add an Anthropic key in settings.' });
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
  try {
    const anthropic = keys.withKey('anthropic', apiKey => new Anthropic({ apiKey, baseURL: 'https://api.anthropic.com' }));
    stream = anthropic.messages.stream({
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
      if (seq === askSeq) send('claude:event', { id, type: 'delta', text: delta });
    });
    await stream.finalMessage();
    if (seq === askSeq) send('claude:event', { id, type: 'done' });
  } catch (err) {
    if (seq === askSeq && err.name !== 'AbortError' && err.name !== 'APIUserAbortError') {
      send('claude:event', { id, type: 'error', message: 'Could not get an answer. Check your connection and Anthropic key.' });
    }
  } finally {
    if (currentStream === stream) currentStream = null;
  }
}

function abortAssistant() {
  askSeq++;
  if (currentStream) { try { currentStream.abort(); } catch { /* ignore */ } }
}

module.exports = { CLAUDE_MODEL, hasAssistant, ask, abortAssistant };
