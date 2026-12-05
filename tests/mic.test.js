'use strict';

// Her ears: the audio helpers (16 kHz WAV, end of speech) and speech-to-text (stt.js), online with a
// pretend service and local with a pretend whisper-cli.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const stt = require('../src/main/stt');

const audioModule = () => import(`data:text/javascript;base64,${fs.readFileSync(path.join(__dirname, '../src/renderer/js/audio.js')).toString('base64')}`);
const wavOf = (n = 8000) => Buffer.alloc(44 + n * 2, 1);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'capri-stt-'));

test('encodeWav writes a 16 kHz mono 16-bit header and clips', async () => {
  const { encodeWav } = await audioModule();
  const view = new DataView(encodeWav(new Float32Array([0, 1, -1, 2, -2]), 16000));
  assert.equal(String.fromCharCode(...[0, 1, 2, 3].map((i) => view.getUint8(i))), 'RIFF');
  assert.equal(view.getUint32(24, true), 16000);
  assert.equal(view.getUint16(22, true), 1);
  assert.equal(view.getUint16(34, true), 16);
  assert.equal(view.getUint32(40, true), 10);
  assert.equal(view.getInt16(46, true), 32767);
  assert.equal(view.getInt16(48, true), -32768);
  assert.equal(view.getInt16(50, true), 32767, 'clipped');
});

test('resample brings 48 kHz down to 16 kHz', async () => {
  const { resample } = await audioModule();
  const out = resample(new Float32Array(48000).fill(0.5), 48000, 16000);
  assert.equal(out.length, 16000);
  assert.ok(out.every((v) => Math.abs(v - 0.5) < 1e-6));
  assert.equal(resample(new Float32Array(10), 16000, 16000).length, 10);
});

test('the endpointer ends on silence after speech, and gives up on silence alone', async () => {
  const { Endpointer } = await audioModule();
  const a = new Endpointer();
  const events = [];
  for (let i = 0; i < 6; i++) a.push(0.002, 85); // quiet room
  for (let i = 0; i < 10; i++) events.push(a.push(0.1, 85)); // talking
  assert.ok(events.includes('speech'));
  let end = null;
  for (let i = 0; i < 30 && !end; i++) end = a.push(0.002, 85);
  assert.equal(end, 'silence');

  const b = new Endpointer();
  let result = null;
  for (let i = 0; i < 200 && !result; i++) result = b.push(0.002, 85);
  assert.equal(result, 'nospeech');
  assert.equal(b.spoke, false);
});

test('a noisy room does not keep it listening forever', async () => {
  const { Endpointer } = await audioModule();
  const e = new Endpointer();
  for (let i = 0; i < 6; i++) e.push(0.02, 85); // constant hum
  for (let i = 0; i < 10; i++) e.push(0.15, 85);
  let end = null;
  for (let i = 0; i < 30 && !end; i++) end = e.push(0.02, 85);
  assert.equal(end, 'silence');
});

test('clean drops blanks and invented subtitle credits', () => {
  assert.equal(stt.clean(' [BLANK_AUDIO] '), '');
  assert.equal(stt.clean('Sous-titrage Société Radio-Canada'), '');
  assert.equal(stt.clean('  bonjour   Capri (musique) '), 'bonjour Capri');
});

test('local: runs whisper-cli with the model and returns what it prints', { skip: process.platform === 'win32' }, async () => {
  const home = tmp();
  const bin = path.join(home, 'whisper-cli');
  fs.writeFileSync(bin, '#!/bin/sh\nif [ ! -f "$4" ]; then echo missing >&2; exit 2; fi\necho "  ouvre spotify "\n', { mode: 0o755 });
  fs.writeFileSync(path.join(home, 'ggml-base.bin'), 'x');
  const cfg = {};
  assert.deepEqual(Object.keys(stt.info(cfg, home)).sort(), ['bin', 'dir', 'local', 'model', 'online']);
  assert.equal(stt.info(cfg, home).local, true);
  const text = await stt.transcribe(cfg, wavOf(), { engine: 'local', lang: 'fr', home });
  assert.equal(text, 'ouvre spotify');
  fs.rmSync(home, { recursive: true, force: true });
});

test('local: found in a sub-folder, and "nolocal" when missing', async () => {
  const home = tmp();
  await assert.rejects(stt.transcribe({}, wavOf(), { engine: 'local', home }), { code: 'nolocal' });
  const sub = path.join(home, 'whisper-bin-x64');
  fs.mkdirSync(sub);
  fs.writeFileSync(path.join(sub, process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli'), '');
  fs.writeFileSync(path.join(sub, 'ggml-small.bin'), '');
  assert.equal(stt.info({}, home).local, true);
  fs.rmSync(home, { recursive: true, force: true });
});

test('online: posts the WAV to the Groq transcription endpoint with the key and language', async () => {
  const real = global.fetch;
  let seen;
  global.fetch = async (url, init) => {
    seen = { url, auth: init.headers.authorization, form: init.body };
    return new Response(JSON.stringify({ text: ' salut Capri ' }), { status: 200 });
  };
  try {
    const home = tmp();
    const text = await stt.transcribe({ apiKeys: { groq: 'gsk_test' } }, wavOf(), { engine: 'online', lang: 'fr', home });
    assert.equal(text, 'salut Capri');
    assert.equal(seen.url, 'https://api.groq.com/openai/v1/audio/transcriptions');
    assert.equal(seen.auth, 'Bearer gsk_test');
    assert.equal(seen.form.get('language'), 'fr');
    assert.equal(seen.form.get('model'), 'whisper-large-v3-turbo');
    assert.equal(seen.form.get('file').size, wavOf().length);
  } finally {
    global.fetch = real;
  }
});

test('online: a refused key says so with a code; no key at all is "nokey"', async () => {
  const real = global.fetch;
  global.fetch = async () => new Response(JSON.stringify({ error: { message: 'Invalid API Key' } }), { status: 401 });
  try {
    const home = tmp();
    await assert.rejects(stt.transcribe({ apiKeys: { openai: 'bad' } }, wavOf(), { engine: 'online', home }), { code: 'nokey', message: 'Invalid API Key' });
    const saved = { ...process.env };
    delete process.env.GROQ_API_KEY;
    delete process.env.OPENAI_API_KEY;
    await assert.rejects(stt.transcribe({}, wavOf(), { engine: 'online', home }), { code: 'nokey' });
    await assert.rejects(stt.transcribe({}, wavOf(), { engine: 'auto', home }), { code: 'nostt' });
    Object.assign(process.env, saved);
  } finally {
    global.fetch = real;
  }
});

test('too short or too long recordings', async () => {
  const home = tmp();
  assert.equal(await stt.transcribe({ apiKeys: { groq: 'k' } }, Buffer.alloc(10), { engine: 'online', home }), '');
  await assert.rejects(stt.transcribe({ apiKeys: { groq: 'k' } }, Buffer.alloc(9 * 1024 * 1024), { engine: 'online', home }), { code: 'toolong' });
});

test('auto prefers the local engine when it is ready, else online', async () => {
  const real = global.fetch;
  global.fetch = async () => new Response(JSON.stringify({ text: 'online' }), { status: 200 });
  try {
    const home = tmp();
    assert.equal(await stt.transcribe({ apiKeys: { groq: 'k' } }, wavOf(), { home }), 'online');
  } finally {
    global.fetch = real;
  }
});

test('parseWake finds her name and what follows it', async () => {
  const { parseWake } = await audioModule();
  assert.deepEqual(parseWake('Capri, ouvre Spotify'), { command: 'ouvre Spotify' });
  assert.deepEqual(parseWake('Hey Capri.'), { command: '' });
  assert.deepEqual(parseWake('kapri ?  baisse le son'), { command: 'baisse le son' });
  assert.equal(parseWake('on parle de capricorne'), null);
  assert.equal(parseWake('bonjour tout le monde'), null);
  assert.equal(parseWake(''), null);
});

test('the segmenter cuts sentences, drops clicks and follows the room', async () => {
  const { Segmenter } = await audioModule();
  const run = (levels) => {
    const s = new Segmenter();
    const events = [];
    for (const [level, n] of levels) for (let i = 0; i < n; i++) { const e = s.push(level, 85); if (e) events.push(e); }
    return events;
  };
  assert.deepEqual(run([[0.003, 20], [0.12, 12], [0.003, 15]]), ['start', 'end']);
  assert.ok(!run([[0.003, 20], [0.2, 1], [0.003, 15]]).includes('end'), 'one block is not speech');
  assert.deepEqual(run([[0.003, 10], [0.15, 120]]).slice(0, 2), ['start', 'end'], 'cut at the limit');
  assert.deepEqual(run([[0.02, 40], [0.003, 40]]), [], 'a hum alone is not speech');
});

test('gemini: the audio is sent inline to the chat model and the text comes back', async () => {
  const real = global.fetch;
  let seen;
  global.fetch = async (url, init) => {
    seen = { url, key: init.headers['x-goog-api-key'], body: JSON.parse(init.body) };
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Capri, ouvre ' }, { text: 'Spotify' }] } }] }), { status: 200 });
  };
  try {
    const home = tmp();
    const cfg = { provider: 'gemini', chatModel: 'models/gemini-3.5-flash-lite', apiKeys: { gemini: 'AIza-test' } };
    assert.equal(stt.info(cfg, home).online, 'gemini');
    const text = await stt.transcribe(cfg, wavOf(), { engine: 'online', home, prompt: 'Capri' });
    assert.equal(text, 'Capri, ouvre Spotify');
    assert.ok(seen.url.endsWith('/models/gemini-3.5-flash-lite:generateContent'), seen.url);
    assert.equal(seen.key, 'AIza-test');
    const parts = seen.body.contents[0].parts;
    assert.equal(parts[1].inline_data.mime_type, 'audio/wav');
    assert.equal(Buffer.from(parts[1].inline_data.data, 'base64').length, wavOf().length);
    assert.match(parts[0].text, /Capri/);
  } finally {
    global.fetch = real;
  }
});

test('gemini: a refused key is "nokey"', async () => {
  const real = global.fetch;
  global.fetch = async () => new Response(JSON.stringify({ error: { message: 'API key not valid' } }), { status: 400 });
  try {
    await assert.rejects(stt.transcribe({ provider: 'gemini', apiKeys: { gemini: 'x' } }, wavOf(), { engine: 'online', home: tmp() }), { code: 'nokey' });
  } finally {
    global.fetch = real;
  }
});
