// Her ears, when you are not talking to her: the shortcut and "Capri" (she acts on her name, even put
// away), the list of microphones for her menu, and shrinking into her biochip when she has not spoken
// for the time you set. Everything is in her Microphone menu (main.js).
//
// "Capri" listening keeps the microphone open, cut into sentences here; each one is transcribed (on
// this PC, or online if you allowed it) and only looked at for her name: nothing else is kept or sent
// to her.

import { Mic } from './mic.js';
import { parseWake } from './audio.js';

const RETRY_MS = 5000;
const IDLE_CHECK_MS = 15000;

export class Ears {
  constructor({ host, chat, voice, brain, capri, panel }) {
    Object.assign(this, { host, chat, voice, brain, capri, panel });
    this.mic = new Mic();
    this.watcher = null;
    this.sig = null;
    this.cfg = {};
    this.processing = false;
    this.retry = null;
    this.warned = false;
  }

  async start() {
    this.host.onConfig((cfg) => this.sync(cfg));
    navigator.mediaDevices?.addEventListener?.('devicechange', () => this.pushDevices());
    this.cfg = await this.host.getConfig();
    this.sync(this.cfg);
    this.pushDevices(true);
    setInterval(() => this.checkIdle(), IDLE_CHECK_MS);
  }

  // The microphones, for her menu's Microphone source (only this window can list them)
  async pushDevices(ask = false) {
    if (!Mic.supported) return;
    const list = await this.mic.devices({ ask }).catch(() => []);
    this.host.micDevices(list.map(({ id, label }) => ({ id, label })));
  }

  sync(cfg) {
    this.cfg = cfg;
    const want = Boolean(cfg.micWake) && Mic.supported;
    const sig = `${want}|${cfg.micId || ''}|${cfg.wakeOnline}`;
    if (sig === this.sig) return;
    this.sig = sig;
    this.stopWatch();
    if (want) this.startWatch();
    else this.warned = false;
  }

  stopWatch() {
    clearTimeout(this.retry);
    this.watcher?.stop();
    this.watcher = null;
  }

  async startWatch() {
    const { host, panel } = this;
    const t = this.brain.t.chat.mic;
    const info = await host.sttInfo();
    // on this PC; online only if you said so (it sends everything she hears)
    if (!info.local && !(this.cfg.wakeOnline && info.online)) {
      if (!this.warned) panel.say({ kind: 'info', face: 'aside', line: t.wakeNeed, hold: 7000 });
      this.warned = true;
      return;
    }
    const sig = this.sig;
    try {
      const watcher = await this.mic.watch({
        deviceId: this.cfg.micId || '',
        onSentence: (wav) => this.heard(wav, info.local ? 'local' : 'online'),
        onEnd: () => {
          if (this.watcher !== watcher || this.sig !== sig) return; // stopped on purpose
          this.watcher = null; // unplugged, or Windows took it: she tries again in a moment
          this.retry = setTimeout(() => this.sig === sig && this.startWatch(), RETRY_MS);
        },
      });
      if (this.sig !== sig) {
        watcher.stop();
        return;
      }
      this.watcher = watcher;
      this.pushDevices(); // names are there now
    } catch (err) {
      if (this.sig !== sig) return;
      if (err.name === 'NotAllowedError' || err.name === 'SecurityError') panel.say({ kind: 'info', face: 'wide', line: t.denied, hold: 8000 });
      else this.retry = setTimeout(() => this.sig === sig && this.startWatch(), RETRY_MS * 3);
    }
  }

  // A sentence: does it start with her name? Not while you are already talking to her.
  async heard(wav, engine) {
    const { chat, host } = this;
    if (this.processing || chat.listening || chat.hearing || chat.turn) return;
    this.processing = true;
    try {
      const res = await host.sttTranscribe(wav, { engine, lang: this.brain.lang, prompt: 'wake' });
      const wake = res.ok ? parseWake(res.text) : null;
      if (!wake) return;
      this.voice.play('blip');
      if (wake.command.split(/\s+/).filter(Boolean).length >= 2) await chat.submit(wake.command);
      else await chat.listen(); // only her name: she listens for the rest
    } finally {
      this.processing = false;
    }
  }

  // She hasn't spoken for the time you set (and nothing is going on): into her biochip
  checkIdle() {
    const minutes = Number(this.cfg.idleStow) || 0;
    const { capri, panel, chat } = this;
    if (!minutes || capri.stowed || capri.stowing || capri.busy || panel.visible) return;
    if (chat.open || chat.listening || chat.hearing || chat.turn) return;
    if (performance.now() - panel.lastSaid < minutes * 60000) return;
    this.host.setConfig({ visible: false }); // her tray menu and Ctrl+Alt+C follow
    capri.stow();
  }
}
