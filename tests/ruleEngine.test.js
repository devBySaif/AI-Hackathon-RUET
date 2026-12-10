const test = require('node:test');
const assert = require('node:assert/strict');
const { evaluateRules } = require('../src/services/ruleEngine');

const ruleset = {
  default: { decision: 'APPROVE', reason: 'NONE' },
  rules: [
    { id: 'R-ATO-02', priority: 10, enabled: true, text: "If the customer's SIM was swapped 60 minutes ago or less, and it's a transfer to a payee they have never paid before, and on top of both of those either the amount is 50000 Taka or more or the account has already sent 1 or more outgoing payments (transfers, MFS cash-outs, card payments or bill payments) in the 10 minutes before this one, then decline it as an account takeover, freeze the account, and don't check any further rules." },
    { id: 'R-ATO-03', priority: 20, enabled: true, text: 'If the customer has failed to log in 2 or more times in the 45 minutes before this event, and their SIM was swapped 60 minutes ago or less, hold it for the analysts as an account takeover, and keep checking the rest.' },
  ],
};

test('holds the Night 0 transfer with R-ATO-03', () => {
  const outcome = evaluateRules(ruleset, { 'f.mins_since_sim_swap': 15, 'counterparty.is_new': true, 'f.out_count_10m': 0, 'f.failed_logins_45m': 2, amount: 15000 });
  assert.equal(outcome.decision, 'HOLD');
  assert.deepEqual(outcome.matches.map((match) => match.id), ['R-ATO-03']);
});

test('declines and freezes the high-value account-takeover transfer', () => {
  const outcome = evaluateRules(ruleset, { 'f.mins_since_sim_swap': 15, 'counterparty.is_new': true, 'f.out_count_10m': 0, 'f.failed_logins_45m': 0, amount: 50000 });
  assert.equal(outcome.decision, 'DECLINE');
  assert.equal(outcome.matches[0].freeze, true);
});

test('approves when no rule matches', () => {
  const outcome = evaluateRules(ruleset, { 'f.mins_since_sim_swap': null, 'counterparty.is_new': false, 'f.out_count_10m': 0, 'f.failed_logins_45m': 0, amount: 500 });
  assert.equal(outcome.decision, 'APPROVE');
  assert.deepEqual(outcome.matches, []);
});
