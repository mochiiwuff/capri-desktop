'use strict';

// Her hands on the PC: the loop (look, decide, act), with a pretend screen, AI and mouse.

const test = require('node:test');
const assert = require('node:assert/strict');
const { run, parseReply } = require('../src/main/agent');
const { parseKeys, Input } = require('../src/main/pcinput');

const reply = (action, extra = {}) => JSON.stringify({ observation: 'a screen', money_risk: false, action, ...extra });

function setup(replies, over = {}) {
  const calls = [];
  const events = [];
  const queue = [...replies];
  let mouse = { x: 0, y: 0 };
  const input = {
    click: async (x, y, button, clicks) => { mouse = { x, y }; calls.push(['click', x, y, button, clicks]); },
    move: async (x, y) => { mouse = { x, y }; calls.push(['move', x, y]); },
    drag: async (...a) => calls.push(['drag', ...a]),
    scroll: async (...a) => calls.push(['scroll', ...a]),
    keys: async (vks, hold) => calls.push(['keys', vks, hold]),
    type: async (t) => calls.push(['type', t]),
    cursor: async () => over.cursor?.(mouse) || mouse,
  };
  const deps = {
    ask: async (messages) => {
      calls.push(['ask', messages.at(-1).content.length]);
      const next = queue.shift();
      if (next instanceof Error) throw next;
      return next;
    },
    capture: async () => ({ b64: 'AAAA', physW: 2000, physH: 1000, originX: 100, originY: 0 }),
    input,
    emit: (e) => events.push(e),
    title: async () => over.title || 'My game',
    sleep: async () => {},
  };
  return { calls, events, deps };
}
const acts = (calls) => calls.filter((c) => c[0] !== 'ask');

test('a click lands where the AI pointed, in physical pixels of that screen, then she finishes', async () => {
  const { calls, events, deps } = setup([reply({ type: 'click', x: 500, y: 250, target: 'Play' }), reply({ type: 'done', summary: 'played' })]);
  const out = await run({ task: 'play', deps });
  assert.deepEqual(out, { outcome: 'done', summary: 'played', steps: 1 });
  assert.deepEqual(acts(calls), [['click', 1100, 250, 'left', 1]]);
  assert.deepEqual(events.map((e) => e.text), ['click Play']);
});

test('she never clicks something about money, nor when the AI says a screen is about it', async () => {
  for (const target of ['Buy now', 'Acheter', 'Boutique', '4,99 €']) {
    const { calls, deps } = setup([reply({ type: 'click', x: 1, y: 1, target })]);
    assert.equal((await run({ task: 'play', deps })).outcome, 'money', target);
    assert.deepEqual(acts(calls), []);
  }
  const risky = setup([reply({ type: 'click', x: 1, y: 1, target: 'OK' }, { money_risk: true })]);
  assert.equal((await run({ task: 'play', deps: risky.deps })).outcome, 'money');
  assert.deepEqual(acts(risky.calls), []);
});

test('a payment window in front stops her before she even looks', async () => {
  const { calls, deps } = setup([reply({ type: 'click', x: 1, y: 1 })], { title: 'Checkout - Shop' });
  assert.equal((await run({ task: 'play', deps })).outcome, 'money');
  assert.deepEqual(calls, []);
});

test('she never types a card number, nor presses system keys', async () => {
  let t = setup([reply({ type: 'type', text: '4111 1111 1111 1111' })]);
  assert.equal((await run({ task: 'x', deps: t.deps })).outcome, 'money');
  assert.deepEqual(acts(t.calls), []);
  t = setup([reply({ type: 'key', keys: 'alt+f4' })]);
  assert.equal((await run({ task: 'x', deps: t.deps })).outcome, 'keys');
  t = setup([reply({ type: 'key', keys: 'win+r' })]);
  assert.equal((await run({ task: 'x', deps: t.deps })).outcome, 'keys');
});

test('keys, text, scroll and drag are done', async () => {
  const { calls, deps } = setup([
    reply({ type: 'key', keys: 'ctrl+s' }), reply({ type: 'key', keys: 'w', hold_ms: 500 }), reply({ type: 'type', text: 'héllo' }),
    reply({ type: 'scroll', x: 500, y: 500, amount: -3 }), reply({ type: 'drag', x: 0, y: 0, x2: 1000, y2: 1000 }), reply({ type: 'done', summary: '' }),
  ]);
  assert.equal((await run({ task: 'x', deps, watchMouse: false })).outcome, 'done');
  assert.deepEqual(acts(calls), [['keys', [17, 83], 60], ['keys', [87], 500], ['type', 'héllo'], ['scroll', 1100, 500, -3], ['drag', 100, 0, 2100, 1000]]);
});

test('if you take the mouse back she stops', async () => {
  const { deps } = setup([reply({ type: 'click', x: 500, y: 500, target: 'Play' }), reply({ type: 'click', x: 600, y: 500, target: 'Next' })], { cursor: () => ({ x: 5, y: 5 }) });
  assert.equal((await run({ task: 'x', deps })).outcome, 'moved');
});

test('Ctrl+Alt+X (the abort signal) stops her', async () => {
  const abort = new AbortController();
  const { calls, deps } = setup([reply({ type: 'click', x: 1, y: 1, target: 'a' }), reply({ type: 'click', x: 2, y: 2, target: 'b' })]);
  deps.input.click = async () => { calls.push(['click']); abort.abort(); };
  assert.equal((await run({ task: 'x', deps, signal: abort.signal })).outcome, 'stopped');
  assert.equal(calls.filter((c) => c[0] === 'click').length, 1);
});

test('replies that are not JSON are retried, then she gives up', async () => {
  const bad = setup(['hmm', 'nope', 'still no']);
  assert.equal((await run({ task: 'x', deps: bad.deps })).outcome, 'error');
  const fine = setup(['hmm', '```json\n' + reply({ type: 'done', summary: 'ok' }) + '\n```']);
  assert.equal((await run({ task: 'x', deps: fine.deps })).outcome, 'done');
});

test('a busy AI is waited for, an error is reported', async () => {
  const busy = Object.assign(new Error('busy'), { code: 'busy' });
  const a = setup([busy, reply({ type: 'done', summary: 'ok' })]);
  assert.equal((await run({ task: 'x', deps: a.deps })).outcome, 'done');
  const b = setup([new Error('no key')]);
  assert.deepEqual(await run({ task: 'x', deps: b.deps }), { outcome: 'error', summary: 'no key', steps: 0 });
});

test('the step limit, and being stuck on the same action', async () => {
  const same = reply({ type: 'key', keys: 'space' });
  const a = setup(Array(20).fill(same));
  assert.equal((await run({ task: 'x', deps: a.deps })).outcome, 'fail');
  const varied = setup(Array.from({ length: 5 }, (_, i) => reply({ type: 'key', keys: 'space', hold_ms: 100 + i })));
  assert.equal((await run({ task: 'x', deps: varied.deps, maxSteps: 3 })).outcome, 'limit');
});

test('she asks you when she needs you', async () => {
  const { deps } = setup([reply({ type: 'ask', question: 'Which account?' })]);
  assert.deepEqual(await run({ task: 'x', deps }), { outcome: 'ask', summary: 'Which account?', steps: 0 });
});

test('replies are read strictly', () => {
  assert.equal(parseReply('{"action":{"type":"click","x":1200,"y":5}}'), null);
  assert.equal(parseReply('{"action":{"type":"click","x":"5","y":5}}'), null);
  assert.equal(parseReply('{"action":{"type":"format_disk"}}'), null);
  assert.equal(parseReply('{"action":{"type":"key","keys":"banana"}}'), null);
  assert.equal(parseReply('{"action":{"type":"type","text":"' + 'a'.repeat(300) + '"}}'), null);
  assert.equal(parseReply('no json'), null);
  assert.deepEqual(parseReply('{"observation":"o","money_risk":true,"action":{"type":"wait","ms":10}}'), { observation: 'o', moneyRisk: true, action: { type: 'wait', ms: 200 } });
});

test('key names turn into virtual keys', () => {
  assert.deepEqual(parseKeys('Ctrl+Shift+S'), [17, 16, 83]);
  assert.deepEqual(parseKeys('space'), [32]);
  assert.deepEqual(parseKeys('f5'), [116]);
  assert.deepEqual(parseKeys('1'), [49]);
  assert.equal(parseKeys('ctrl+alt+shift+x+y'), null);
  assert.equal(parseKeys('banana'), null);
});

test('the input helper speaks JSON lines and survives a helper that stops', async () => {
  const { PassThrough } = require('node:stream');
  const { EventEmitter } = require('node:events');
  const spawnFn = () => {
    const child = new EventEmitter();
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => child.emit('exit');
    let buffer = '';
    child.stdin.on('data', (d) => {
      buffer += d;
      for (const line of buffer.split('\n').slice(0, -1)) {
        const req = JSON.parse(line);
        if (req.op === 'title') child.stdout.write(`${JSON.stringify({ ok: true, id: req.id, title: Buffer.from('Fenêtre é', 'utf8').toString('base64') })}\n`);
        else if (req.op === 'cursor') child.stdout.write(`${JSON.stringify({ ok: true, id: req.id, pos: '12,34' })}\n`);
        else if (req.op === 'text') child.stdout.write(`${JSON.stringify({ ok: true, id: req.id, echo: Buffer.from(req.b64, 'base64').toString('utf8') })}\n`);
        else child.stdout.write(`${JSON.stringify({ ok: false, id: req.id, error: 'nope' })}\n`);
      }
      buffer = buffer.split('\n').pop();
    });
    return child;
  };
  const input = new Input({ spawnFn, platform: 'win32' });
  assert.equal(await input.title(), 'Fenêtre é');
  assert.deepEqual(await input.cursor(), { x: 12, y: 34 });
  assert.equal((await input.call({ op: 'text', b64: Buffer.from('héllo ✓').toString('base64') })).echo, 'héllo ✓');
  await assert.rejects(input.click(1, 2), /nope/);
  input.stop();
  assert.throws(() => new Input({ platform: 'linux' }).start(), { code: 'unsupported' });
});

test('vision: pictures go to the OpenAI-style endpoint, and only to servers that can take them', async () => {
  const llm = require('../src/main/llm');
  const real = global.fetch;
  let seen;
  global.fetch = async (url, init) => {
    seen = { url, body: JSON.parse(init.body), auth: init.headers.authorization };
    return new Response(JSON.stringify({ choices: [{ message: { content: '{"action":{"type":"wait"}}' } }] }), { status: 200 });
  };
  try {
    const messages = [{ role: 'user', content: [{ type: 'text', text: 'hi' }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' } }] }];
    const text = await llm.visionChat('gemini', { apiKeys: { gemini: 'k' } }, { model: 'gemini-x', messages });
    assert.equal(text, '{"action":{"type":"wait"}}');
    assert.match(seen.url, /generativelanguage\.googleapis\.com.*\/chat\/completions$/);
    assert.equal(seen.auth, 'Bearer k');
    assert.equal(seen.body.messages[0].content[1].image_url.url, 'data:image/jpeg;base64,AAAA');
    await assert.rejects(llm.visionChat('ollama', {}, { model: 'm', messages }), { code: 'novision' });
    await assert.rejects(llm.visionChat('claude', {}, { model: 'm', messages }), { code: 'novision' });
    global.fetch = async () => new Response('{"error":{"message":"quota"}}', { status: 429 });
    await assert.rejects(llm.visionChat('gemini', { apiKeys: { gemini: 'k' } }, { model: 'm', messages }), { code: 'busy' });
  } finally {
    global.fetch = real;
  }
});
