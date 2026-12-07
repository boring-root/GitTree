const assert = require('node:assert/strict');
const test = require('node:test');
const { parseChatReply } = require('../dist/chat');
const { OllamaClient } = require('../dist/ollama');

test('reads a single reviewed action and treats explanatory replies as chat', () => {
  assert.deepEqual(parseChatReply(JSON.stringify({ reply: 'Ready to commit.', action: 'commit', value: 'Update docs' })), {
    reply: 'Ready to commit.',
    instruction: { action: 'commit', value: 'Update docs' }
  });
  assert.deepEqual(parseChatReply('A commit saves staged changes.'), { reply: 'A commit saves staged changes.' });
});

test('rejects unrecognized model actions and missing action arguments', () => {
  for (const action of ['shell', 'forcePush', 'constructor', '__proto__', 'stage', 'commit']) {
    assert.equal(parseChatReply(JSON.stringify({ reply: 'Suggested.', action })).instruction, undefined);
  }
  assert.deepEqual(parseChatReply(JSON.stringify({ reply: 'Ready.', action: 'branch', value: '--force' })).instruction, {
    action: 'branch'
  });
});

test('Ollama prefers an installed local model and sends prompts only to loopback', async () => {
  const calls = [];
  const client = new OllamaClient(async (url, options) => {
    calls.push({ url, options });
    if (url.endsWith('/api/tags')) return Response.json({ models: [
      { name: 'mistral:7b' },
      { name: 'qwen2.5:3b' },
      { name: 'remote-alias', remote_host: 'https://ollama.com' },
      { name: 'example:cloud' }
    ] });
    return Response.json({ message: { content: '{"reply":"Hello."}' } });
  });
  const signal = new AbortController().signal;
  const model = await client.selectModel('', signal);
  assert.equal(model, 'qwen2.5:3b');
  await assert.rejects(client.selectModel('remote-alias', signal), /installed local model/);
  await assert.rejects(client.selectModel('example:cloud', signal), /installed local model/);
  assert.equal(await client.reply(model, 'GitTree prompt.', [{ role: 'user', text: 'Hello' }], signal), '{"reply":"Hello."}');
  assert.ok(calls.every(call => call.url.startsWith('http://127.0.0.1:11434/') && call.options.redirect === 'error'));
  const request = JSON.parse(calls.at(-1).options.body);
  assert.equal(request.model, model);
  assert.equal(request.stream, false);
  assert.deepEqual(request.messages.map(message => message.role), ['system', 'user']);
  assert.equal(calls.at(-1).options.headers.Authorization, undefined);
  await client.reply('qwen3:8b', 'GitTree prompt.', [{ role: 'user', text: 'Hello' }], signal);
  assert.equal(JSON.parse(calls.at(-1).options.body).think, false);
});

test('Ollama gives setup guidance when the service or a local model is missing', async () => {
  const signal = new AbortController().signal;
  const offline = new OllamaClient(async () => { throw new TypeError('fetch failed'); });
  const empty = new OllamaClient(async () => Response.json({ models: [] }));
  await assert.rejects(offline.selectModel('', signal), /Open Ollama/);
  await assert.rejects(empty.selectModel('', signal), /ollama pull qwen2.5:3b/);
});
