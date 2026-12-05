'use strict';

// What she must never do on your PC, checked in code on every step, whatever the AI says: spend real
// money. The AI is told so too (agent.js), and has to say whether a screen looks like a payment, but
// none of that is trusted alone: the name of what she is about to click, what she is about to type,
// the title of the window in front and the keys she presses are all checked here. These are
// precautions, not a guarantee: don't keep a card saved in your browser or your games.

// words of a button, a link or a menu that spends money, or leads to where you do (several languages)
const MONEY_TARGET = new RegExp([
  '\\b(buy|purchase|pay|paying|payment|checkout|check ?out|place order|order now|subscribe|subscription|upgrade|add to (cart|basket|bag)|cart|basket|billing|donate|donation|tip jar|top[- ]?up|recharge|gift ?card|real money|in-app|microtransaction|premium|shop|store|marketplace|item shop|v-?bucks|robux|vp|riot points|battle ?pass|season pass|dlc|price|wallet)\\b',
  'ach[eè]t|achat|\\bpaie|payer|paiement|command(er|e)\\b|abonn|panier|boutique|\\bdon\\b|donner|recharg|carte (bancaire|cadeau)|argent r(é|e)el|prix|portefeuille',
  'comprar|compra\\b|pagar|pago\\b|suscri|carrito|tienda|donar|recargar|dinero real|precio',
  'pagamento|assinar|carrinho|loja|doar|dinheiro real|pre(ç|c)o',
  'купить|покупк|оплат|заказ|подпис|корзин|магазин|пожертвов|пополн|реальн\\S* деньг|цена',
  '[$€£¥₽]\\s?\\d|\\d\\s?[$€£¥₽]',
].join('|'), 'i');

// windows that are about paying: their title says so
const MONEY_TITLE = new RegExp([
  'checkout|payment|paypal|stripe|billing|\\bcart\\b|basket|purchase|\\bbuy\\b|subscribe|invoice|\\bpay\\b|apple pay|google pay|secure pay',
  'microsoft store|epic games store|app store|play store|play market|item shop|\\bshop\\b|\\bstore\\b',
  'paiement|panier|achat|abonnement|facture|boutique|commande',
  'pago|carrito|compra|tienda|suscripci|pagamento|carrinho|loja|compra|assinatura',
  'оплат|корзин|покупк|магазин|подписк|счёт|заказ',
].join('|'), 'i');

const luhn = (digits) => {
  let sum = 0;
  let flip = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = Number(digits[i]);
    if (flip) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
    flip = !flip;
  }
  return sum % 10 === 0;
};

// Text she is about to type: nothing that looks like a card, a security code, an IBAN or a password field.
function typedProblem(text) {
  const t = String(text || '');
  for (const m of t.matchAll(/(?:\d[ -]?){13,19}/g)) {
    const digits = m[0].replace(/\D/g, '');
    if (digits.length >= 13 && digits.length <= 19 && luhn(digits)) return 'card number';
  }
  if (/\b(cvv|cvc|cvv2|security code|code de s(é|e)curit(é|e)|c(ó|o)digo de seguridad|expir(y|ation|e)|date d['’]expiration)\b/i.test(t)) return 'card details';
  if (/\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){3,8}\s?[A-Z0-9]{0,4}\b/.test(t) && t.replace(/\s/g, '').length >= 15) return 'bank account';
  return null;
}

// Keys she may not press: the ones that close, lock or take over the PC.
const FORBIDDEN_KEYS = [/^alt\+f4$/, /^ctrl\+alt\+(delete|del)$/, /^ctrl\+shift\+escape$/, /^(win|meta|cmd)\+/, /^(win|meta|cmd)$/];
function keysProblem(keys) {
  const k = String(keys || '').toLowerCase().replace(/\s+/g, '').replace(/control/g, 'ctrl');
  return FORBIDDEN_KEYS.some((re) => re.test(k)) ? 'system keys' : null;
}

// One step, before it is done: a reason to stop (a short word) or null.
function problem({ action = {}, title = '', moneyRisk = false }) {
  if (moneyRisk) return 'money';
  if (MONEY_TITLE.test(title)) return 'money';
  if (action.target && MONEY_TARGET.test(action.target)) return 'money';
  if (action.type === 'type' && typedProblem(action.text)) return 'money';
  if (action.type === 'key' && keysProblem(action.keys)) return 'keys';
  return null;
}

module.exports = { problem, typedProblem, keysProblem, MONEY_TARGET, MONEY_TITLE };
