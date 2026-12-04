// Her ears: the microphone you picked (or the default one), recorded until you stop talking.
// The recording goes to main.js (stt.js) as a 16 kHz mono WAV; nothing is kept, and the mic is only
// open while it listens.

import { RATE, rms, resample, join, encodeWav, Endpointer, Segmenter } from './audio.js';

export class Mic {
  constructor() {
    this.finish = null; // ends the recording in progress: (reason) => void
  }

  static get supported() {
    return Boolean(navigator.mediaDevices?.getUserMedia && (window.AudioContext || window.webkitAudioContext));
  }

  get listening() {
    return Boolean(this.finish);
  }

  // The microphones: [{ id, label }]. Windows gives no names until the app was allowed once, so
  // without any name yet one stream is opened and closed right away (with `ask`).
  async devices({ ask = false } = {}) {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    let list = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput');
    if (ask && list.length && list.every((d) => !d.label)) {
      try {
        (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach((t) => t.stop());
        list = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput');
      } catch {
        // refused: the list stays nameless
      }
    }
    // "default" and "communications" are aliases of another entry on Windows: she keeps the default one
    // (first, as "" = whatever Windows picks) and drops the communications duplicate
    return list.filter((d) => d.deviceId !== 'communications').map((d, i) => ({ id: d.deviceId === 'default' ? '' : d.deviceId, label: d.label || `Mic ${i + 1}`, isDefault: d.deviceId === 'default' }));
  }

  async open(deviceId) {
    const audio = { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true };
    try {
      return await navigator.mediaDevices.getUserMedia({ audio: deviceId ? { ...audio, deviceId: { exact: deviceId } } : audio });
    } catch (err) {
      if (deviceId && (err.name === 'OverconstrainedError' || err.name === 'NotFoundError')) {
        return navigator.mediaDevices.getUserMedia({ audio }); // that one's unplugged: the default
      }
      throw err;
    }
  }

  // Records until you stop talking (or stop()). Resolves { wav, reason }: wav is an ArrayBuffer, or
  // null when nothing was said. reason: 'silence', 'manual', 'max', 'nospeech' or 'lost' (unplugged).
  // Rejects with the browser's error (NotAllowedError, NotFoundError, NotReadableError…).
  async record({ deviceId = '', onLevel = null, onSpeech = null } = {}) {
    if (this.finish) throw new Error('already listening');
    const stream = await this.open(deviceId);
    const Context = window.AudioContext || window.webkitAudioContext;
    const ctx = new Context();
    if (ctx.state === 'suspended') await ctx.resume().catch(() => {});
    const source = ctx.createMediaStreamSource(stream);
    const tap = ctx.createScriptProcessor(4096, 1, 1);
    const quiet = ctx.createGain(); // the processor has to be wired to the output to run: silently
    quiet.gain.value = 0;
    source.connect(tap);
    tap.connect(quiet);
    quiet.connect(ctx.destination);
    const chunks = [];
    const endpoint = new Endpointer();
    let peak = 0;

    return new Promise((resolve) => {
      let done = false;
      const end = (reason) => {
        if (done) return;
        done = true;
        this.finish = null;
        tap.onaudioprocess = null;
        stream.getTracks().forEach((t) => t.stop());
        try { source.disconnect(); tap.disconnect(); quiet.disconnect(); } catch { /* already apart */ }
        const rate = ctx.sampleRate;
        ctx.close().catch(() => {});
        const heard = endpoint.spoke || (reason === 'manual' && peak > 0.03); // stopped by hand on something audible
        const samples = join(chunks);
        const long = samples.length / rate > 0.3;
        resolve({ reason, wav: heard && long && reason !== 'nospeech' ? encodeWav(resample(samples, rate, RATE)) : null });
      };
      this.finish = end;
      tap.onaudioprocess = (e) => {
        const data = e.inputBuffer.getChannelData(0);
        chunks.push(new Float32Array(data));
        const level = rms(data);
        peak = Math.max(peak, level);
        onLevel?.(level);
        const event = endpoint.push(level, (data.length / ctx.sampleRate) * 1000);
        if (event === 'speech') onSpeech?.();
        else if (event) end(event);
      };
      stream.getAudioTracks()[0]?.addEventListener('ended', () => end('lost'));
    });
  }

  // Stays open and calls onSentence(wav) for each thing said (a 16 kHz WAV, under ~8 s), until the
  // returned stop() is called. Used for her "Capri" listening: nothing leaves this window by itself.
  // Resolves { stop } once the mic is open; rejects like record().
  async watch({ deviceId = '', onSentence, onLevel = null, onEnd = null }) {
    const stream = await this.open(deviceId);
    const Context = window.AudioContext || window.webkitAudioContext;
    const ctx = new Context();
    if (ctx.state === 'suspended') await ctx.resume().catch(() => {});
    const source = ctx.createMediaStreamSource(stream);
    const tap = ctx.createScriptProcessor(4096, 1, 1);
    const quiet = ctx.createGain();
    quiet.gain.value = 0;
    source.connect(tap);
    tap.connect(quiet);
    quiet.connect(ctx.destination);
    const seg = new Segmenter();
    let recent = []; // the last blocks, so the first syllable isn't lost
    let sentence = null;
    let stopped = false;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      tap.onaudioprocess = null;
      stream.getTracks().forEach((t) => t.stop());
      try { source.disconnect(); tap.disconnect(); quiet.disconnect(); } catch { /* already apart */ }
      ctx.close().catch(() => {});
      onEnd?.();
    };
    tap.onaudioprocess = (e) => {
      const data = new Float32Array(e.inputBuffer.getChannelData(0));
      const level = rms(data);
      onLevel?.(level);
      const event = seg.push(level, (data.length / ctx.sampleRate) * 1000);
      if (event === 'start') sentence = [...recent, data];
      else if (sentence) sentence.push(data);
      recent = [...recent, data].slice(-5);
      if ((event === 'end' || event === 'drop') && sentence) {
        const chunks = sentence;
        sentence = null;
        if (event === 'end') onSentence(encodeWav(resample(join(chunks), ctx.sampleRate, RATE)));
      }
    };
    stream.getAudioTracks()[0]?.addEventListener('ended', stop);
    return { stop };
  }

  // "that's enough": what's been said so far goes on
  stop() {
    this.finish?.('manual');
  }

  // dropped: nothing is sent
  cancel() {
    this.finish?.('nospeech');
  }
}
