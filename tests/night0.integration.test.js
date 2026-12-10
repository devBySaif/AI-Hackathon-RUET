require('dotenv').config();
const test = require('node:test');
const mongoose = require('mongoose');
const assert = require('node:assert/strict');
const connectDB = require('../src/config/db');
const { decide } = require('../src/services/sequenceService');
const Session = require('../src/models/Session');
const Account = require('../src/models/Account');
const Event = require('../src/models/Event');
const Hold = require('../src/models/Hold');
const FraudPayee = require('../src/models/FraudPayee');

const sessionId = `TEST-NIGHT0-${Date.now()}`;
test.after(async () => mongoose.disconnect());
const customer = { id: 'C-113', segment: 'SALARIED', age_band: '26-35', avg_monthly_out: 30000, home_geo: 'Rajshahi', account_age_days: 1460, last_active_days: 1 };
const ruleOne = { id: 'R-ATO-02', priority: 10, enabled: true, text: "If the customer's SIM was swapped 60 minutes ago or less, and it's a transfer to a payee they have never paid before, and on top of both of those either the amount is 50000 Taka or more or the account has already sent 1 or more outgoing payments (transfers, MFS cash-outs, card payments or bill payments) in the 10 minutes before this one, then decline it as an account takeover, freeze the account, and don't check any further rules." };
const ruleTwo = { id: 'R-ATO-03', priority: 20, enabled: true, text: 'If the customer has failed to log in 2 or more times in the 45 minutes before this event, and their SIM was swapped 60 minutes ago or less, hold it for the analysts as an account takeover, and keep checking the rest.' };
const rules = { version: 'R-1', default: { decision: 'APPROVE', reason: 'NONE' }, rules: [ruleOne] };
const updatedRules = { version: 'R-2', default: { decision: 'APPROVE', reason: 'NONE' }, rules: [ruleOne, ruleTwo] };
function envelope(seq, type, ts, fields = {}) { return { session_id: sessionId, seq, type, ts, received_at: ts, ...fields }; }

test('concurrent duplicate SESSION_START requests are idempotent', async () => {
  await connectDB();
  const concurrentSessionId = `${sessionId}-START-RACE`;
  const ts = '2026-12-10T22:30:00+06:00';
  const event = {
    session_id: concurrentSessionId,
    seq: 1,
    type: 'SESSION_START',
    ts,
    received_at: ts,
    config: {
      night_start: ts,
      night_end: '2026-12-11T04:00:00+06:00',
      hold_capacity_per_hour: 1,
      gap_timeout_ms: 1500,
      accounts: [{ account_id: 'A-RACE', customer_id: 'C-RACE', balance: 1000 }],
      rules: { version: 'race', default: { decision: 'APPROVE', reason: 'NONE' }, rules: [] },
    },
  };
  try {
    const responses = await Promise.all([decide(event), decide(event)]);
    assert.deepEqual(responses, [{ decision: 'ACK', reason_codes: ['NONE'], matched_rules: [], actions: [] }, { decision: 'ACK', reason_codes: ['NONE'], matched_rules: [], actions: [] }]);
    assert.equal(await Event.countDocuments({ sessionId: concurrentSessionId, seq: 1 }), 1);
    assert.equal(await Account.countDocuments({ sessionId: concurrentSessionId }), 1);
  } finally {
    await Promise.all([
      Session.deleteMany({ sessionId: concurrentSessionId }),
      Account.deleteMany({ sessionId: concurrentSessionId }),
      Event.deleteMany({ sessionId: concurrentSessionId }),
      Hold.deleteMany({ sessionId: concurrentSessionId }),
      FraudPayee.deleteMany({ sessionId: concurrentSessionId }),
    ]);
  }
});

test('replays the key Night 0 path end-to-end', async () => {
  await connectDB();
  try {
    assert.equal((await decide(envelope(1, 'SESSION_START', '2026-12-10T22:30:00+06:00', { config: { night_start: '2026-12-10T22:30:00+06:00', night_end: '2026-12-11T04:00:00+06:00', hold_capacity_per_hour: 5, gap_timeout_ms: 1500, accounts: [{ account_id: 'A-113', customer_id: 'C-113', balance: 80000 }], rules } }))).decision, 'ACK');
    await assert.rejects(
      decide(envelope(2, 'BILL_PAY', '2026-12-10T22:35:00+06:00', { customer, account_id: 'A-MISSING', amount: 100, biller_category: 'ELECTRICITY' })),
      (error) => error.code === 'UNKNOWN_ACCOUNT' && error.statusCode === 400,
    );
    await decide(envelope(2, 'LOGIN', '2026-12-10T22:40:00+06:00', { customer, device_id: 'D-ff02', geo: 'Dhaka', success: false }));
    const simSwap = decide(envelope(4, 'SIM_SWAP', '2026-12-10T23:05:00+06:00', { customer, received_at: '2026-12-10T23:05:04+06:00' }));
    await decide(envelope(3, 'LOGIN', '2026-12-10T23:03:00+06:00', { customer, device_id: 'D-ff02', geo: 'Dhaka', success: false, received_at: '2026-12-10T23:06:10+06:00' }));
    await simSwap;
    await decide(envelope(5, 'RULES_UPDATE', '2026-12-10T23:10:00+06:00', { rules: updatedRules }));
    const response = await decide(envelope(6, 'TRANSFER', '2026-12-10T23:20:00+06:00', { customer, account_id: 'A-113', amount: 15000, rail: 'NPSB', device_id: 'D-ff02', geo: 'Dhaka', counterparty: { account_id: 'X-771', bank: 'Eastern Bank', name: 'Rakib Traders', first_seen: null }, memo: 'invest bonus' }));
    assert.equal(response.decision, 'HOLD');
    assert.deepEqual(response.reason_codes, ['ACCOUNT_TAKEOVER']);
    assert.deepEqual(response.matched_rules, ['R-ATO-03']);
    assert.equal(response.balance_after, 65000);
    assert.equal(response.facts['f.mins_since_sim_swap'], 15);
    assert.equal(response.facts['f.failed_logins_45m'], 2);
    assert.equal(response.facts['f.out_count_10m'], 0);
    assert.deepEqual(Object.keys(response.facts), [
      'f.mins_since_sim_swap',
      'counterparty.is_new',
      'f.out_count_10m',
      'f.failed_logins_45m',
    ]);
    assert.equal((await decide(envelope(7, 'SESSION_END', '2026-12-10T23:30:00+06:00'))).decision, 'ACK');
  } finally {
    await Promise.all([Session.deleteMany({ sessionId }), Account.deleteMany({ sessionId }), Event.deleteMany({ sessionId }), Hold.deleteMany({ sessionId }), FraudPayee.deleteMany({ sessionId })]);
  }
});

test('hold capacity stays consumed after an analyst releases a hold', async () => {
  await connectDB();
  const capacitySessionId = `${sessionId}-CAPACITY`;
  const holdRules = { version: 'capacity', default: { decision: 'APPROVE', reason: 'NONE' }, rules: [
    { id: 'HOLD-ALL', priority: 1, enabled: true, text: 'When the amount is 1 Taka or more, hold it for the analysts with no fraud reason, and keep checking the rest.' },
  ] };
  const event = (seq, type, ts, fields = {}) => ({ session_id: capacitySessionId, seq, type, ts, received_at: ts, ...fields });
  const transfer = (seq, minute) => event(seq, 'TRANSFER', `2026-12-10T23:${minute}:00+06:00`, {
    customer, account_id: 'A-CAPACITY', amount: 100, rail: 'NPSB', device_id: 'D-1', geo: 'Rajshahi',
    counterparty: { account_id: 'X-1', bank: 'Other Bank', name: 'Payee', first_seen: null },
  });
  try {
    await decide(event(1, 'SESSION_START', '2026-12-10T22:30:00+06:00', { config: {
      night_start: '2026-12-10T22:30:00+06:00', night_end: '2026-12-11T04:00:00+06:00',
      hold_capacity_per_hour: 1, gap_timeout_ms: 1500,
      accounts: [{ account_id: 'A-CAPACITY', customer_id: customer.id, balance: 1000 }], rules: holdRules,
    } }));
    assert.equal((await decide(transfer(2, '40'))).decision, 'HOLD');
    await decide(event(3, 'ANALYST_VERDICT', '2026-12-10T23:41:00+06:00', { ref_seq: 2, verdict: 'FRAUD' }));
    const response = await decide(transfer(4, '42'));
    assert.equal(response.decision, 'APPROVE');
    assert.deepEqual(response.reason_codes, ['HOLD_CAPACITY_EXCEEDED']);
    assert.equal(response.balance_after, 900);
  } finally {
    await Promise.all([
      Session.deleteMany({ sessionId: capacitySessionId }),
      Account.deleteMany({ sessionId: capacitySessionId }),
      Event.deleteMany({ sessionId: capacitySessionId }),
      Hold.deleteMany({ sessionId: capacitySessionId }),
      FraudPayee.deleteMany({ sessionId: capacitySessionId }),
    ]);
  }
});

test('settles internal holds by verdict, remembers fraud payees, and keeps frozen credits', async () => {
  await connectDB();
  const ledgerSessionId = `${sessionId}-LEDGER`;
  const ts = (minute) => `2026-12-10T23:${String(minute).padStart(2, '0')}:00+06:00`;
  const event = (seq, type, minute, fields = {}) => ({
    session_id: ledgerSessionId,
    seq,
    type,
    ts: ts(minute),
    received_at: ts(minute),
    ...fields,
  });
  const holdRules = {
    version: 'hold',
    default: { decision: 'APPROVE', reason: 'NONE' },
    rules: [{
      id: 'HOLD-ALL',
      priority: 1,
      enabled: true,
      text: 'When the amount is 1 Taka or more, hold it for the analysts with no fraud reason, and keep checking the rest.',
    }],
  };
  const fraudRules = {
    version: 'fraud',
    default: { decision: 'APPROVE', reason: 'NONE' },
    rules: [{
      id: 'FRAUD-PAYEE',
      priority: 1,
      enabled: true,
      text: "If the payee is a confirmed fraudster, decline it as mule activity, freeze the account, and don't check any further rules.",
    }],
  };
  const internalTransfer = (seq, minute, amount) => event(seq, 'TRANSFER', minute, {
    customer,
    account_id: 'A-LEDGER',
    amount,
    rail: 'INTERNAL',
    device_id: 'D-LEDGER',
    geo: 'Rajshahi',
    counterparty: { account_id: 'A-RECIPIENT', bank: 'Byte City Bank', name: 'Recipient', first_seen: null },
  });
  try {
    await decide(event(1, 'SESSION_START', 0, { config: {
      night_start: ts(0),
      night_end: '2026-12-11T04:00:00+06:00',
      hold_capacity_per_hour: 10,
      gap_timeout_ms: 1500,
      accounts: [
        { account_id: 'A-LEDGER', customer_id: customer.id, balance: 1000 },
        { account_id: 'A-RECIPIENT', customer_id: 'C-RECIPIENT', balance: 100 },
      ],
      rules: { version: 'approve', default: { decision: 'APPROVE', reason: 'NONE' }, rules: [] },
    } }));
    const firstTransfer = internalTransfer(2, 1, 100);
    const [approved, duplicate] = await Promise.all([decide(firstTransfer), decide(firstTransfer)]);
    assert.equal(approved.decision, 'APPROVE');
    assert.deepEqual(duplicate, approved);
    assert.equal((await Account.findOne({ sessionId: ledgerSessionId, accountId: 'A-RECIPIENT' })).balance, 200);

    await decide(event(3, 'RULES_UPDATE', 2, { rules: holdRules }));
    const heldLegit = await decide(internalTransfer(4, 3, 200));
    assert.equal(heldLegit.decision, 'HOLD');
    assert.equal((await Account.findOne({ sessionId: ledgerSessionId, accountId: 'A-RECIPIENT' })).balance, 200);
    await decide(event(5, 'ANALYST_VERDICT', 4, { ref_seq: 4, verdict: 'LEGIT' }));
    assert.equal((await Account.findOne({ sessionId: ledgerSessionId, accountId: 'A-RECIPIENT' })).balance, 400);

    const heldFraud = await decide(internalTransfer(6, 5, 50));
    assert.equal(heldFraud.decision, 'HOLD');
    await decide(event(7, 'ANALYST_VERDICT', 6, { ref_seq: 6, verdict: 'FRAUD' }));
    assert.equal((await Account.findOne({ sessionId: ledgerSessionId, accountId: 'A-LEDGER' })).balance, 700);

    await decide(event(8, 'RULES_UPDATE', 7, { rules: fraudRules }));
    const declined = await decide(internalTransfer(9, 8, 100));
    assert.equal(declined.decision, 'DECLINE');
    assert.deepEqual(declined.actions, [{ type: 'FREEZE', account_id: 'A-LEDGER' }]);
    assert.equal(declined.balance_after, 700);
    const frozen = await decide(internalTransfer(10, 9, 100));
    assert.equal(frozen.decision, 'DECLINE');
    assert.deepEqual(frozen.reason_codes, ['ACCOUNT_FROZEN']);
    const credited = await decide(event(11, 'SALARY_CREDIT', 10, {
      customer,
      account_id: 'A-LEDGER',
      amount: 50,
      source: 'Employer',
    }));
    assert.equal(credited.decision, 'APPROVE');
    assert.equal(credited.balance_after, 750);
  } finally {
    await Promise.all([
      Session.deleteMany({ sessionId: ledgerSessionId }),
      Account.deleteMany({ sessionId: ledgerSessionId }),
      Event.deleteMany({ sessionId: ledgerSessionId }),
      Hold.deleteMany({ sessionId: ledgerSessionId }),
      FraudPayee.deleteMany({ sessionId: ledgerSessionId }),
    ]);
  }
});
