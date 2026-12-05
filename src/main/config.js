'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { app } = require('electron');

const DEFAULTS = {
  scale: 0.6,        // sprite scale, 0.6 ≈ 250px tall
  muted: false,
  volume: 0.7,
  lang: 'auto',      // 'auto' follows the system language, or 'fr' / 'en'
  displayId: null,   // null = primary display
  wander: true,      // random teleports when idle
  possess: true,     // now and then she dives into the window she sits on and takes it over
  visible: true,
  welcomed: false,   // she has introduced herself (her welcome panel)
  assistant: 'auto', // the coding assistant she watches: 'claude' or 'codex' ('auto': whichever has her hooks)
  linked: false,     // a Claude Code event has reached her at least once
  chatModel: null,   // the model she talks with (null: the provider's first one)
  provider: 'ollama', // who answers her chat: a key of llm.js PROVIDERS
  apiKeys: {},       // { openai: 'sk-...' }, else the provider's env variable
  customUrl: '',     // the 'custom' provider: any OpenAI-compatible base URL (http://host:port/v1)
  claudeCwd: null,   // the folder Claude Code works in (null: your home folder)
  userName: '',      // what she calls you
  persona: '',       // how you want her, in your words (her chat)
  myLines: [],       // lines of yours she says now and then, with hers
  memories: [],      // things you asked her to remember (her chat)
  claudeMode: 'default', // Claude Code's permission mode in her chat: 'default' only reads, 'acceptEdits' edits without asking
  claude: true,      // she watches Claude Code (off: she just keeps you company, no word of it)
  rest: 'corner',    // where she rests when nothing's going on: 'corner', or 'taskbar' (sitting on it)
  theme: 'nightcity', // her windows: 'nightcity' (the cyberpunk.net HUD) or 'classic' (her first ones, violet)
  motion: 'auto',    // her animations: 'auto' (like Windows' animation effects), 'full' or 'reduced'
  motionAsked: false, // she asked once, Windows' animations being off, whether to move anyway
  pcMode: 'simple',  // what she may do on the PC: 'simple' (open apps, music) or 'full' (also see the screen, click, type, play)
  agentMax: 80,      // most steps she takes for one thing you asked in full mode
  agentWatchMouse: true, // she stops when you take the mouse back
  micId: '',         // the microphone she listens with ('' = the one Windows picks)
  micAuto: true,     // what you say is sent to her as soon as you stop talking (off: it lands in the text box)
  micHotkey: '',     // a global shortcut that opens her ears, even when she's put away (an Electron accelerator, '' = none)
  micWake: false,    // the mic stays open and she acts when she hears "Capri" (kept on this PC, unless wakeOnline)
  wakeOnline: false, // allows that to go through the online service (it then sends everything she hears)
  idleStow: 0,       // minutes without her speaking before she shrinks into her biochip (0 = never)
  sttEngine: 'auto', // who turns your voice into text: 'online' (Groq / OpenAI Whisper), 'local' (whisper.cpp), or 'auto'
  sttBinary: null,   // whisper.cpp's whisper-cli, when it isn't in her whisper folder
  sttModel: null,    // a ggml-*.bin model, same
  render: 'auto',   // how her window is drawn: 'auto', 'gl' (OpenGL) or 'software' (no graphics card), for PCs that show it black
  follow: true,      // with several screens, she follows the pointer to the one you're on
  jealous: true,     // she gets jealous when she sees you on another AI (bond.js)
  closePages: true,  // jealous, she closes their pages in your browser, and pages to download them
  reminders: [],     // the reminders she keeps: [{ id, at, text, made }] (reminders.js)
  bond: null,        // how close she is to you: { xp, first, last, days, streak, caps } (bond.js)
  pcReact: true,     // she reacts to your PC: the processor at full tilt, the battery, the network, a USB stick, a game (pc.js)
  watchScreen: false, // she looks at your screen now and then and says something about it (look.js)
  lookAsked: false,  // she told you what looking means (where the picture goes) and you said yes
  breaks: true,      // after two hours at your PC without a real break, she tells you to take one (breaks.js)
  setups: {},        // your setups, by name: the apps you had open and where (setups.js)
  gameClose: [],     // the apps game mode closes, as you named them
  gameMode: null,    // game mode on: { plan, closed, since }, to put everything back after
};

let cache = null;

function file() {
  return path.join(app.getPath('userData'), 'config.json');
}

function load(fresh = false) {
  if (cache && !fresh) return cache;
  try {
    cache = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(file(), 'utf8')) };
  } catch {
    cache = { ...DEFAULTS };
  }
  return cache;
}

function save(patch) {
  cache = { ...load(), ...patch };
  try {
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    fs.writeFileSync(file(), JSON.stringify(cache, null, 2));
  } catch (err) {
    console.error('[capri] could not save config:', err.message);
  }
  return cache;
}

module.exports = { load, save, file, DEFAULTS };
