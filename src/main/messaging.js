'use strict';

// Sending a message for you in a chat app that is installed on this PC (Windows), when you ask her to
// and click the button: she brings the app to the front, opens the conversation with the app's own quick
// search (Discord: Ctrl+K), checks in the window's title that it IS the person you named, types the
// message and presses Enter. Nothing is sent to anyone else: if the title doesn't name them, she
// presses Escape and tells you.
//
// This is the "keyboard only" kind of thing (no screen reading), so it is there in her simple mode too.

const { typedProblem } = require('./pcsafety');
const { parseKeys } = require('./pcinput');

const RECIPES = {
  discord: { proc: 'Discord', launch: 'discord', search: 'ctrl+k', title: /discord/i },
};

const MAX_TEXT = 500;

// Why this message may not be sent (a short word), or null
function problem({ app, name, text }) {
  if (!RECIPES[app]) return 'unsupported';
  if (typeof name !== 'string' || !/^[\p{L}\p{N}_. -]{1,32}$/u.test(name.trim()) || /^(everyone|here)$/i.test(name.trim())) return 'name';
  if (typeof text !== 'string') return 'refused';
  const t = text.trim();
  if (!t || t.length > MAX_TEXT || /[\r\n\u0000-\u001f]/.test(t)) return 'refused';
  if (t.startsWith('/')) return 'refused';              // a slash command, not a message
  if (/@(everyone|here)\b|<@/i.test(t)) return 'refused'; // nobody gets pinged by her
  if (typedProblem(t)) return 'refused';                // nor a card number
  return null;
}

async function send({ app, name, text }, { input, launchApp, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const bad = problem({ app, name, text });
  if (bad) return { ok: false, code: bad };
  const recipe = RECIPES[app];
  const who = name.trim();
  const message = text.trim();
  const fail = (code, title = '') => ({ ok: false, code, title });

  // the app in front (started first if it isn't running: it can take a while)
  let found = (await input.focus(recipe.proc)).found;
  if (!found) {
    await launchApp(recipe.launch);
    for (let i = 0; i < 40 && !found; i++) {
      await sleep(1000);
      found = (await input.focus(recipe.proc)).found;
    }
    if (!found) return fail('noapp');
    await sleep(3000); // it has a window, not yet its conversations
  }
  await sleep(500);
  let title = await input.title();
  if (!recipe.title.test(title)) {
    await input.focus(recipe.proc);
    await sleep(700);
    title = await input.title();
    if (!recipe.title.test(title)) return fail('focus', title);
  }

  // the conversation: the app's quick search, the name, the first result
  await input.keys(parseKeys(recipe.search));
  await sleep(600);
  await input.type(who);
  await sleep(1000);
  await input.keys([13]);
  await sleep(1000);

  // is it them? the window's title names the conversation
  title = await input.title();
  if (!recipe.title.test(title) || !title.toLowerCase().includes(who.toLowerCase())) {
    await input.keys([27]);
    return fail('wrong', title);
  }
  await input.type(message);
  await sleep(200);
  await input.keys([13]);
  await sleep(300);
  return { ok: true };
}

module.exports = { send, problem, RECIPES };
