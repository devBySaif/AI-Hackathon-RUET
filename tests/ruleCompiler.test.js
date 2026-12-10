const test = require('node:test');
const assert = require('node:assert/strict');
const { compileRuleset } = require('../src/services/ruleCompiler');
const { evaluate } = require('../src/services/ruleEvaluator');

const nightZeroRule = {
  id: 'R-ATO-02',
  priority: 10,
  enabled: true,
  text: "If the customer's SIM was swapped 60 minutes ago or less, and it's a transfer to a payee they have never paid before, and on top of both of those either the amount is 50000 Taka or more or the account has already sent 1 or more outgoing payments (transfers, MFS cash-outs, card payments or bill payments) in the 10 minutes before this one, then decline it as an account takeover, freeze the account, and don't check any further rules.",
};

test('compiles both sides of the Night 0 either condition', () => {
  const [rule] = compileRuleset({ rules: [nightZeroRule] });
  assert.deepEqual(rule.when, {
    all: [
      { fact: 'f.mins_since_sim_swap', op: 'lte', value: 60 },
      { fact: 'counterparty.is_new', op: 'eq', value: true },
      { any: [
        { fact: 'event.amount', op: 'gte', value: 50000 },
        { fact: 'f.out_count_10m', op: 'gte', value: 1 },
      ] },
    ],
  });
  assert.deepEqual(rule.readFacts, ['f.mins_since_sim_swap', 'counterparty.is_new', 'event.amount', 'f.out_count_10m']);
});

test('unknown condition phrases do not become an always-true rule', () => {
  const [rule] = compileRuleset({ rules: [{ ...nightZeroRule, text: 'When the unlisted signal is at least 3, decline it as an account takeover and keep checking the rest.' }] });
  assert.equal(evaluate([rule], {}, { decision: 'APPROVE', reason: 'NONE' }).decision, 'APPROVE');
});

test('same-priority rules use code-point id ordering', () => {
  const supplementary = String.fromCodePoint(0x10000);
  const privateUse = String.fromCodePoint(0xe000);
  const rules = [
    { id: supplementary, priority: 1, enabled: true, when: { all: [] }, then: { decision: 'APPROVE', reason: 'NONE' }, stop: true },
    { id: privateUse, priority: 1, enabled: true, when: { all: [] }, then: { decision: 'DECLINE', reason: 'CARD_TESTING' }, stop: true },
  ];
  assert.deepEqual(evaluate(rules, {}, { decision: 'APPROVE', reason: 'NONE' }).matched.map((rule) => rule.id), [privateUse]);
});

test('extracts feature thresholds without confusing them with window sizes', () => {
  const [rule] = compileRuleset({ rules: [{
    id: 'COUNT-CHECK',
    priority: 1,
    enabled: true,
    text: 'If at least 3 failed logins in the 45 minutes before this event and at least 2 card payments in the 10 minutes before this event, decline it as card testing and keep checking the rest.',
  }] });
  assert.deepEqual(rule.when, { all: [
    { fact: 'f.failed_logins_45m', op: 'gte', value: 3 },
    { fact: 'f.card_count_10m', op: 'gte', value: 2 },
  ] });
  assert.deepEqual(rule.readFacts, ['f.failed_logins_45m', 'f.card_count_10m']);
});

test('parses typed event values and the 60-plus age band', () => {
  const [rule] = compileRuleset({ rules: [{
    id: 'EVENT-CHECK',
    priority: 1,
    enabled: true,
    text: 'When the transaction type is a transfer and the customer age band is aged 60 or more, decline it as mule activity and keep checking the rest.',
  }] });
  assert.deepEqual(rule.when, { all: [
    { fact: 'event.type', op: 'eq', value: 'TRANSFER' },
    { fact: 'event.customer.age_band', op: 'eq', value: '60+' },
  ] });
});

test('parses numeric, enum-list, missing, and case-insensitive text operators', () => {
  const [rule] = compileRuleset({ rules: [{
    id: 'OPERATOR-CHECK',
    priority: 1,
    enabled: true,
    text: 'If the account balance is less than 5000 and the transfer rail is one of: "NPSB", "INTERNAL" and the memo contains any of these, ignoring case: "Rent", "Food", decline it as card testing and keep checking the rest.',
  }] });
  assert.deepEqual(rule.when, { all: [
    { fact: 'account.balance', op: 'lt', value: 5000 },
    { fact: 'event.rail', op: 'in', value: ['NPSB', 'INTERNAL'] },
    { fact: 'event.memo', op: 'contains_any', value: ['Rent', 'Food'] },
  ] });

  const [missingRule] = compileRuleset({ rules: [{
    id: 'MISSING-CHECK',
    priority: 1,
    enabled: true,
    text: 'When the memo is missing or null, hold it for the analysts with no fraud reason, and keep checking the rest.',
  }] });
  assert.deepEqual(missingRule.when, { fact: 'event.memo', op: 'is_missing', value: null });
});

test('parses none-of lists, inequality, and strict boolean values', () => {
  const [rule] = compileRuleset({ rules: [{
    id: 'TYPE-CHECK',
    priority: 1,
    enabled: true,
    text: 'If the memo is none of these: "Cash", "Rent" and whether the login worked is not equal to true, decline it with no fraud reason and keep checking the rest.',
  }] });
  assert.deepEqual(rule.when, { all: [
    { fact: 'event.memo', op: 'not_in', value: ['Cash', 'Rent'] },
    { fact: 'event.success', op: 'neq', value: true },
  ] });
});

test('parses unquoted published enum lists and amount comparisons', () => {
  const [rule] = compileRuleset({ rules: [{
    id: 'PLAIN-VALUES',
    priority: 1,
    enabled: true,
    text: 'If the transaction type is one of transfer and login, and the amount is more than 7000 Taka, hold it for the analysts as dormant reactivation and keep checking the rest.',
  }] });
  assert.deepEqual(rule.when, { all: [
    { fact: 'event.type', op: 'in', value: ['TRANSFER', 'LOGIN'] },
    { fact: 'event.amount', op: 'gt', value: 7000 },
  ] });
});

test('preserves explicit grouping when a group is negated or followed by another condition', () => {
  const [negated] = compileRuleset({ rules: [{
    id: 'NEGATED-GROUP',
    priority: 1,
    enabled: true,
    text: 'If it is not the case that either the transaction type is a transfer or the customer age band is 60+, decline it as card testing and keep checking the rest.',
  }] });
  assert.deepEqual(negated.when, { not: { any: [
    { fact: 'event.type', op: 'eq', value: 'TRANSFER' },
    { fact: 'event.customer.age_band', op: 'eq', value: '60+' },
  ] } });

  const [followed] = compileRuleset({ rules: [{
    id: 'GROUP-TAIL',
    priority: 1,
    enabled: true,
    text: "If the customer's SIM was swapped 60 minutes ago or less, either the amount is 50000 Taka or more or the account has already sent 1 or more outgoing payments in the 10 minutes before this one, and the customer age band is 60+, decline it as account takeover and keep checking the rest.",
  }] });
  assert.deepEqual(followed.when, { all: [
    { fact: 'f.mins_since_sim_swap', op: 'lte', value: 60 },
    { any: [
      { fact: 'event.amount', op: 'gte', value: 50000 },
      { fact: 'f.out_count_10m', op: 'gte', value: 1 },
    ] },
    { fact: 'event.customer.age_band', op: 'eq', value: '60+' },
  ] });
});

test('does not interpret quoted condition values as outcomes', () => {
  const [rule] = compileRuleset({ rules: [{
    id: 'QUOTED-OUTCOME',
    priority: 1,
    enabled: true,
    text: 'If the memo is "account takeover", decline it with no fraud reason and keep checking the rest.',
  }] });
  assert.deepEqual(rule.when, { fact: 'event.memo', op: 'eq', value: 'account takeover' });
  assert.deepEqual(rule.then, { decision: 'DECLINE', reason: 'NONE', freeze: false });
  assert.equal(rule.stop, false);
});

test('infers affirmative and negative Boolean feature phrases', () => {
  const [rule] = compileRuleset({ rules: [{
    id: 'BOOLEAN-FEATURES',
    priority: 1,
    enabled: true,
    text: 'If the payee is a confirmed fraudster and the counterparty is not new and the transaction type is a transfer, decline it as mule activity and keep checking the rest.',
  }] });
  assert.deepEqual(rule.when, { all: [
    { fact: 'counterparty.confirmed_fraud', op: 'eq', value: true },
    { fact: 'counterparty.is_new', op: 'eq', value: false },
    { fact: 'event.type', op: 'eq', value: 'TRANSFER' },
  ] });
});
