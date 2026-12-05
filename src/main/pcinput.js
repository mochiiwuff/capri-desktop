'use strict';

// Her hands on the PC (Windows only): a PowerShell helper (input.ps1) kept running, one JSON line in
// and out per action. Positions are physical pixels.

const path = require('node:path');
const readline = require('node:readline');
const { spawn } = require('node:child_process');

const SCRIPT = path.join(__dirname, 'input.ps1').replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
const TIMEOUT_MS = 8000;

const NAMES = {
  enter: 13, return: 13, esc: 27, escape: 27, space: 32, spacebar: 32, tab: 9, backspace: 8, delete: 46, del: 46, insert: 45,
  up: 38, down: 40, left: 37, right: 39, home: 36, end: 35, pageup: 33, pagedown: 34,
  shift: 16, ctrl: 17, control: 17, alt: 18, capslock: 20, win: 91, meta: 91, cmd: 91, // (the Win key is refused by pcsafety.js)
  ',': 188, '.': 190, '-': 189, '=': 187, ';': 186, '/': 191, '[': 219, ']': 221, "'": 222, '`': 192, '\\': 220,
};
for (let i = 1; i <= 12; i++) NAMES[`f${i}`] = 111 + i;

// "ctrl+shift+s" -> [17, 16, 83]; null when a key is unknown. (Win keys are refused by pcsafety.js.)
function parseKeys(keys) {
  const parts = String(keys || '').toLowerCase().replace(/\s+/g, '').split('+').filter(Boolean);
  if (!parts.length || parts.length > 4) return null;
  const vks = [];
  for (const p of parts) {
    if (NAMES[p]) vks.push(NAMES[p]);
    else if (/^[a-z]$/.test(p)) vks.push(p.toUpperCase().charCodeAt(0));
    else if (/^[0-9]$/.test(p)) vks.push(p.charCodeAt(0));
    else return null;
  }
  return vks;
}

class Input {
  constructor({ spawnFn = spawn, script = SCRIPT, platform = process.platform } = {}) {
    Object.assign(this, { spawnFn, script, platform });
    this.child = null;
    this.seq = 0;
    this.waiting = new Map();
  }

  start() {
    if (this.child) return;
    if (this.platform !== 'win32') throw Object.assign(new Error('only on Windows'), { code: 'unsupported' });
    const child = this.spawnFn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', this.script], {
      windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.child = child;
    readline.createInterface({ input: child.stdout }).on('line', (line) => {
      let reply;
      try {
        reply = JSON.parse(line);
      } catch {
        return;
      }
      const wait = this.waiting.get(reply.id);
      if (!wait) return;
      this.waiting.delete(reply.id);
      clearTimeout(wait.timer);
      if (reply.ok) wait.resolve(reply);
      else wait.reject(new Error(reply.error || 'input failed'));
    });
    child.stderr?.on('data', (d) => console.error('[capri] input:', String(d).trim()));
    child.on('exit', () => {
      this.child = null;
      for (const wait of this.waiting.values()) {
        clearTimeout(wait.timer);
        wait.reject(new Error('input helper stopped'));
      }
      this.waiting.clear();
    });
  }

  call(cmd) {
    this.start();
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        reject(new Error('input timed out'));
      }, TIMEOUT_MS);
      this.waiting.set(id, { resolve, reject, timer });
      this.child.stdin.write(`${JSON.stringify({ ...cmd, id })}\n`);
    });
  }

  async title() {
    const { title } = await this.call({ op: 'title' });
    return Buffer.from(title || '', 'base64').toString('utf8');
  }

  async cursor() {
    const { pos } = await this.call({ op: 'cursor' });
    const [x, y] = String(pos).split(',').map(Number);
    return { x, y };
  }

  click(x, y, button = 'left', clicks = 1) {
    return this.call({ op: 'click', x, y, button, clicks });
  }

  move(x, y) {
    return this.call({ op: 'move', x, y });
  }

  drag(x, y, x2, y2) {
    return this.call({ op: 'drag', x, y, x2, y2 });
  }

  scroll(x, y, amount) {
    return this.call({ op: 'scroll', x, y, amount });
  }

  keys(vks, hold = 60) {
    return this.call({ op: 'keys', vks, hold });
  }

  // Brings the window of a program to the front: { found }
  focus(proc) {
    return this.call({ op: 'focus', proc });
  }

  type(text) {
    return this.call({ op: 'text', b64: Buffer.from(String(text), 'utf8').toString('base64') });
  }

  stop() {
    try { this.child?.stdin.end(); this.child?.kill(); } catch { /* gone already */ }
    this.child = null;
  }
}

module.exports = { Input, parseKeys };
