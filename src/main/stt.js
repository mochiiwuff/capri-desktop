'use strict';

// Speech to text for her microphone: Whisper, online (Groq or OpenAI, with the key already kept
// for her chat) or local (whisper.cpp: `whisper-cli` and a ggml model). The overlay sends a 16 kHz
// mono WAV (mic.js), so nothing here needs ffmpeg.
//
// Local files: set from her menu (AI model › Microphone), or just dropped in the `whisper` folder
// of her data folder: a whisper-cli(.exe) and a ggml-*.bin model.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { execFile } = require('node:child_process');

const ONLINE = [
  { id: 'groq', url: 'https://api.groq.com/openai/v1', model: 'whisper-large-v3-turbo', env: 'GROQ_API_KEY' },
  { id: 'openai', url: 'https://api.openai.com/v1', model: 'whisper-1', env: 'OPENAI_API_KEY' },
  // Gemini isn't a transcription service: its chat model is given the audio and asked to write it down
  { id: 'gemini', url: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-2.5-flash-lite', env: 'GEMINI_API_KEY', gemini: true },
];
const BINARIES = process.platform === 'win32'
  ? ['whisper-cli.exe', 'whisper-cpp.exe', 'main.exe']
  : ['whisper-cli', 'whisper-cpp', 'main'];

const MAX_BYTES = 8 * 1024 * 1024; // 30 s of 16 kHz mono is under 1 MB

const fail = (message, code) => Object.assign(new Error(message), { code });

// Her whisper folder (electron is only needed here, so the rest can be tested without it)
function dir() {
  const { app } = require('electron');
  return path.join(app.getPath('userData'), 'whisper');
}

const exists = (file) => Boolean(file) && fs.existsSync(file);

// The whisper.cpp binary and the model: the ones picked in her menu, else what's in her folder
// (or in one folder inside it, where a downloaded zip unpacks).
function localFiles(cfg, home = dir()) {
  let bin = exists(cfg.sttBinary) ? cfg.sttBinary : null;
  let model = exists(cfg.sttModel) ? cfg.sttModel : null;
  const folders = [home];
  try {
    for (const entry of fs.readdirSync(home, { withFileTypes: true })) if (entry.isDirectory()) folders.push(path.join(home, entry.name));
  } catch {
    // no folder yet
  }
  for (const folder of folders) {
    if (!bin) bin = BINARIES.map((n) => path.join(folder, n)).find(exists) || null;
    if (!model) {
      try {
        const found = fs.readdirSync(folder).find((f) => /^ggml-.*\.bin$/i.test(f));
        if (found) model = path.join(folder, found);
      } catch {
        // unreadable folder
      }
    }
  }
  return { bin, model };
}

// The online service to use: the one her chat is on if it can, else the first with a key.
function onlineProvider(cfg) {
  const preferred = ONLINE.find((p) => p.id === cfg.provider);
  const order = preferred ? [preferred, ...ONLINE.filter((p) => p !== preferred)] : ONLINE;
  for (const p of order) {
    const key = cfg.apiKeys?.[p.id] || process.env[p.env];
    if (key) {
      // her chat's own Gemini model, when that is who answers (it takes audio too)
      const model = p.gemini && cfg.provider === 'gemini' && cfg.chatModel ? String(cfg.chatModel).replace(/^models\//, '') : p.model;
      return { ...p, key, model };
    }
  }
  return null;
}

// What can transcribe right now (cfg: the config with its keys opened, main.js llmConfig).
function info(cfg, home = dir()) {
  const { bin, model } = localFiles(cfg, home);
  return { online: onlineProvider(cfg)?.id || null, local: Boolean(bin && model), bin: Boolean(bin), model: Boolean(model), dir: home };
}

// Whisper makes up subtitles credits out of silence; "[BLANK_AUDIO]" and the like are not speech.
const JUNK = /^(sous-?titr|subtitles? by|amara\.org|thanks for watching|merci d['’]avoir regard)/i;
function clean(text) {
  const out = String(text || '')
    .replace(/\[[^\]]*\]|\((?:music|musique|silence|applause)[^)]*\)/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return JUNK.test(out) ? '' : out;
}

async function gemini(p, audio, prompt) {
  const ask = `Transcribe this audio verbatim, in the language spoken. Reply with the transcription only. If there is no speech, reply with nothing.${prompt ? ` The name "${prompt}" may be said.` : ''}`;
  const res = await fetch(`${p.url}/models/${encodeURIComponent(p.model)}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': p.key },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: ask }, { inline_data: { mime_type: 'audio/wav', data: audio.toString('base64') } }] }],
      generationConfig: { temperature: 0 },
    }),
    signal: AbortSignal.timeout(30000),
  });
  const body = await res.text().catch(() => '');
  if (!res.ok) {
    let message = body.slice(0, 200) || `answered ${res.status}`;
    try {
      message = JSON.parse(body).error?.message || message;
    } catch {
      // not JSON
    }
    throw fail(message, res.status === 400 && /api key/i.test(message) || res.status === 401 || res.status === 403 ? 'nokey' : null);
  }
  const parts = JSON.parse(body).candidates?.[0]?.content?.parts || [];
  return parts.map((part) => part.text || '').join('');
}

async function online(p, audio, lang, prompt) {
  if (p.gemini) return gemini(p, audio, prompt);
  const form = new FormData();
  form.append('file', new Blob([audio], { type: 'audio/wav' }), 'speech.wav');
  form.append('model', p.model);
  form.append('response_format', 'json');
  form.append('temperature', '0');
  if (prompt) form.append('prompt', prompt); // a word to spell right (her name)
  if (lang && lang !== 'auto') form.append('language', lang);
  const res = await fetch(`${p.url}/audio/transcriptions`, {
    method: 'POST',
    headers: { authorization: `Bearer ${p.key}` },
    body: form,
    signal: AbortSignal.timeout(30000),
  });
  const body = await res.text().catch(() => '');
  if (!res.ok) {
    let message = body.slice(0, 200) || `answered ${res.status}`;
    try {
      const err = JSON.parse(body).error;
      if (err) message = typeof err === 'string' ? err : err.message || message;
    } catch {
      // not JSON
    }
    throw fail(message, res.status === 401 || res.status === 403 ? 'nokey' : null);
  }
  return JSON.parse(body).text || '';
}

function local({ bin, model }, audio, lang, prompt) {
  const file = path.join(os.tmpdir(), `capri-${randomUUID()}.wav`);
  fs.writeFileSync(file, audio, { mode: 0o600 });
  const threads = Math.max(2, Math.min(8, os.cpus().length >> 1));
  const args = ['-m', model, '-f', file, '-l', lang || 'auto', '-nt', '-np', '-t', String(threads)];
  if (prompt) args.push('--prompt', prompt);
  return new Promise((resolve, reject) => {
    execFile(bin, args, { windowsHide: true, timeout: 90000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      fs.rm(file, { force: true }, () => {});
      if (err) return reject(new Error(String(stderr || err.message).trim().split('\n').slice(-2).join(' ').slice(0, 200)));
      return resolve(String(stdout));
    });
  });
}

// What was said, as text ('' when there was nothing in it). engine: 'auto' (local when it's set up,
// else online), 'online' or 'local'. Errors carry a code: 'nokey', 'nolocal', 'nostt'.
async function transcribe(cfg, audio, { engine = 'auto', lang = 'auto', home, prompt = '' } = {}) {
  const wav = ArrayBuffer.isView(audio) ? Buffer.from(audio.buffer, audio.byteOffset, audio.byteLength) : Buffer.from(audio);
  if (wav.length < 1000) return ''; // under a few ms: nothing to transcribe
  if (wav.length > MAX_BYTES) throw fail('recording too long', 'toolong');
  const files = localFiles(cfg, home || dir());
  const hasLocal = Boolean(files.bin && files.model);
  const provider = onlineProvider(cfg);
  let use = engine;
  if (engine === 'auto') use = hasLocal ? 'local' : provider ? 'online' : null;
  if (!use) throw fail('no speech-to-text set up', 'nostt');
  if (use === 'local') {
    if (!hasLocal) throw fail('whisper.cpp not set up', 'nolocal');
    return clean(await local(files, wav, lang, prompt));
  }
  if (!provider) throw fail('no Groq, OpenAI or Gemini key', 'nokey');
  return clean(await online(provider, wav, lang, prompt));
}

// Does this key work? Asked of the service's model list, which costs nothing.
async function checkKey(id, key) {
  const p = ONLINE.find((o) => o.id === id);
  if (!p) throw fail('unknown service', null);
  const headers = p.gemini ? { 'x-goog-api-key': key } : { authorization: `Bearer ${key}` };
  const res = await fetch(`${p.url}/models`, { headers, signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw fail(res.status === 401 || res.status === 403 ? 'the key was refused' : `answered ${res.status}`, 'nokey');
}

module.exports = { ONLINE, dir, info, transcribe, localFiles, clean, checkKey };
