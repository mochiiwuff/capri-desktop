'use strict';

// She never spends real money: the checks that stop her, whatever the AI says.

const test = require('node:test');
const assert = require('node:assert/strict');
const { problem, typedProblem, keysProblem } = require('../src/main/pcsafety');

const step = (over) => problem({ action: { type: 'click', target: 'Play button' }, title: 'My game', ...over });

test('an ordinary click is fine', () => {
  assert.equal(step({}), null);
  assert.equal(step({ action: { type: 'click', target: 'Start game' } }), null);
  assert.equal(step({ action: { type: 'click', target: 'bouton Jouer' } }), null);
  assert.equal(step({ action: { type: 'type', text: 'hello world 123' } }), null);
});

test('buying and paying buttons are refused in every language', () => {
  for (const target of ['Buy now', 'Checkout', 'Add to cart', 'Subscribe', 'Acheter', 'Payer', 'Commander', 'Ajouter au panier', 'Boutique', 'Comprar', 'Pagar', 'Assinar', 'Купить', 'Оплатить', '9,99 €', '$4.99', 'Item Shop', 'Buy V-Bucks', 'Battle Pass', 'Top up', 'Donate']) {
    assert.equal(step({ action: { type: 'click', target } }), 'money', target);
  }
});

test('a payment window stops her, whatever she clicks', () => {
  for (const title of ['Checkout - Amazon', 'PayPal', 'Paiement sécurisé', 'Microsoft Store', 'Epic Games Store', 'Boutique - Jeu', 'Fortnite Item Shop', 'Pagamento']) {
    assert.equal(step({ title }), 'money', title);
  }
  assert.equal(step({ title: 'Minecraft 1.21' }), null);
});

test('the AI saying a screen is about money stops her', () => {
  assert.equal(step({ moneyRisk: true }), 'money');
});

test('card numbers, codes and bank accounts are never typed', () => {
  assert.equal(typedProblem('4111 1111 1111 1111'), 'card number');
  assert.equal(typedProblem('4111-1111-1111-1111'), 'card number');
  assert.equal(typedProblem('5500005555555559'), 'card number');
  assert.equal(typedProblem('cvv 123'), 'card details');
  assert.equal(typedProblem('FR76 3000 6000 0112 3456 7890 189'), 'bank account');
  assert.equal(typedProblem('1234 5678 9012 3456'), null, 'not a valid card number');
  assert.equal(typedProblem('my score is 12345'), null);
  assert.equal(step({ action: { type: 'type', text: '4111111111111111' } }), 'money');
});

test('system keys are refused', () => {
  for (const keys of ['alt+f4', 'Ctrl+Alt+Delete', 'win+r', 'ctrl+shift+escape', 'win']) assert.equal(keysProblem(keys), 'system keys', keys);
  for (const keys of ['w', 'ctrl+s', 'space', 'shift+w', 'enter']) assert.equal(keysProblem(keys), null, keys);
});
