'use strict';

// "Send a message on Discord": reading the request, the refusals, and the window-title check.

const test = require('node:test');
const assert = require('node:assert/strict');
const { send, problem } = require('../src/main/messaging');

const fakeInput = ({ titles, found = true }) => {
  const calls = [];
  let t = 0;
  return {
    calls,
    focus: async () => ({ found }),
    title: async () => titles[Math.min(t++, titles.length - 1)],
    keys: async (k) => { calls.push(['keys', k]); },
    type: async (s) => { calls.push(['type', s]); },
  };
};
const deps = (input) => ({ input, launchApp: async () => {}, sleep: async () => {} });
const dm = { app: 'discord', name: 'Bill', text: 'vien valorant' };

test('parseSend reads the French example and other languages', async () => {
  const { parseSend, parseSendTag } = await import('../src/renderer/js/dm.js');
  assert.deepEqual(parseSend('envoie un message sur discord a bill disant "vien valorant"'), { app: 'discord', name: 'bill', text: 'vien valorant' });
  assert.deepEqual(parseSend('send a message on Discord to Bill saying come play'), { app: 'discord', name: 'Bill', text: 'come play' });
  assert.equal(parseSend('ouvre discord'), null);
  assert.equal(parseSend('joue de la musique'), null);
  assert.deepEqual(parseSendTag('discord | Bill | come | play'), { app: 'discord', name: 'Bill', text: 'come|play' });
  assert.equal(parseSendTag('discord | Bill'), null);
});

test('refused texts and names', () => {
  assert.equal(problem(dm), null);
  for (const text of ['/ban bill', '@everyone venez', 'hi @here', '<@123> yo', 'a\nb', '', 'x'.repeat(501), 'ma carte 4111 1111 1111 1111']) {
    assert.equal(problem({ ...dm, text }), 'refused', text);
  }
  assert.equal(problem({ ...dm, name: 'everyone' }), 'name');
  assert.equal(problem({ ...dm, name: 'a/b' }), 'name');
  assert.equal(problem({ ...dm, app: 'whatsapp' }), 'unsupported');
});

test('sends when the window names the person', async () => {
  const input = fakeInput({ titles: ['Discord', '@Bill - Discord'] });
  const res = await send(dm, deps(input));
  assert.equal(res.ok, true);
  assert.deepEqual(input.calls.filter((c) => c[0] === 'type').map((c) => c[1]), ['Bill', 'vien valorant']);
});

test('wrong conversation: Escape, and the message is never typed', async () => {
  const input = fakeInput({ titles: ['Discord', '@Paul - Discord'] });
  const res = await send(dm, deps(input));
  assert.equal(res.ok, false);
  assert.equal(res.code, 'wrong');
  assert.deepEqual(input.calls.filter((c) => c[0] === 'type').map((c) => c[1]), ['Bill']);
  assert.deepEqual(input.calls.at(-1), ['keys', [27]]);
});

test('no Discord window at all', async () => {
  const res = await send(dm, deps(fakeInput({ titles: ['x'], found: false })));
  assert.equal(res.code, 'noapp');
});
