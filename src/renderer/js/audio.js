// What her microphone needs that doesn't touch the browser (so it can be tested alone): turning what
// the mic gives (floats, at the sound card's rate) into the 16 kHz mono WAV that Whisper wants, and
// knowing when you have finished speaking.

export const RATE = 16000;

export function rms(samples) {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  return samples.length ? Math.sqrt(sum / samples.length) : 0;
}

// Float32 samples at `from` Hz -> at `to` Hz, averaging (a plain decimation would alias).
export function resample(samples, from, to = RATE) {
  if (from === to) return samples;
  const ratio = from / to;
  const out = new Float32Array(Math.floor(samples.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.max(start + 1, Math.min(samples.length, Math.floor((i + 1) * ratio)));
    let sum = 0;
    for (let j = start; j < end; j++) sum += samples[j];
    out[i] = sum / (end - start);
  }
  return out;
}

export function join(chunks) {
  const out = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

// 16-bit PCM WAV, mono.
export function encodeWav(samples, rate = RATE) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const text = (at, s) => { for (let i = 0; i < s.length; i++) view.setUint8(at + i, s.charCodeAt(i)); };
  text(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);   // PCM
  view.setUint16(22, 1, true);   // mono
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return buffer;
}

// Follows the level of the mic, block by block: 'speech' when you start, then 'silence' once you've
// stopped for a moment, or 'nospeech' if you never started, or 'max' at the limit. Its threshold is
// set from the quietest block of the first half second, so a noisy room doesn't keep it listening.
export class Endpointer {
  constructor({ silenceMs = 1300, noSpeechMs = 7000, maxMs = 30000, minSpeechMs = 150 } = {}) {
    Object.assign(this, { silenceMs, noSpeechMs, maxMs, minSpeechMs });
    this.elapsed = 0;
    this.floor = Infinity;
    this.loud = 0;     // ms of speech in a row
    this.quiet = 0;    // ms of silence since the last speech
    this.spoke = false;
  }

  get threshold() {
    return Math.max(0.015, (Number.isFinite(this.floor) ? this.floor : 0) * 3);
  }

  // level: rms of the block, ms: its length. Returns an event name or null.
  push(level, ms) {
    this.elapsed += ms;
    if (this.elapsed <= 500) this.floor = Math.min(this.floor, level);
    const over = level > this.threshold;
    if (over) {
      this.loud += ms;
      this.quiet = 0;
      if (!this.spoke && this.loud >= this.minSpeechMs) {
        this.spoke = true;
        return 'speech';
      }
    } else {
      this.loud = 0;
      if (this.spoke) this.quiet += ms;
    }
    if (this.spoke && this.quiet >= this.silenceMs) return 'silence';
    if (!this.spoke && this.elapsed >= this.noSpeechMs) return 'nospeech';
    if (this.elapsed >= this.maxMs) return 'max';
    return null;
  }
}

// Cuts a microphone that stays open into sentences, for her "Capri" listening: 'start' when someone
// begins to talk, 'end' once they have stopped (a sentence to look at), 'drop' for a noise too short
// to be one. Its threshold follows the room: the floor is learned from the quiet.
export class Segmenter {
  constructor({ endMs = 900, minMs = 400, maxMs = 8000, startMs = 120 } = {}) {
    Object.assign(this, { endMs, minMs, maxMs, startMs });
    this.floor = 0.004;
    this.inside = false;
    this.loud = 0;
    this.len = 0;
    this.quiet = 0;
  }

  get threshold() {
    return Math.max(0.02, this.floor * 3.5);
  }

  push(level, ms) {
    const threshold = this.threshold;
    if (!this.inside) {
      if (level <= threshold) this.floor = this.floor * 0.95 + Math.min(level, 0.05) * 0.05;
      if (level > threshold) {
        this.loud += ms;
        if (this.loud >= this.startMs) {
          this.inside = true;
          this.len = this.loud;
          this.quiet = 0;
          return 'start';
        }
      } else {
        this.loud = 0;
      }
      return null;
    }
    this.len += ms;
    this.quiet = level > threshold * 0.7 ? 0 : this.quiet + ms;
    if (this.quiet >= this.endMs) {
      this.inside = false;
      this.loud = 0;
      return this.len - this.quiet >= this.minMs ? 'end' : 'drop';
    }
    if (this.len >= this.maxMs) {
      this.inside = false;
      this.loud = 0;
      return 'end';
    }
    return null;
  }
}

// Her name in what was heard: { command } is what comes after it ('' when only her name was said), or
// null. Whisper spells it a few ways.
const WAKE = /(?:^|[^\p{L}])(?:capri|kapri|capry|caprie|capree)(?![\p{L}])/iu;
export function parseWake(text) {
  const m = WAKE.exec(String(text || ''));
  if (!m) return null;
  const command = text.slice(m.index + m[0].length).replace(/^[\s,.:;!?¿¡…-]+/u, '').trim();
  return { command };
}
