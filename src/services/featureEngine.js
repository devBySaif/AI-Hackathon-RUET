const Event = require('../models/Event');
const FraudPayee = require('../models/FraudPayee');
const { MONEY_OUT_TYPES } = require('../utils/constants');

function asDate(value, field) { const date = new Date(value); if (Number.isNaN(date.getTime())) { const e = new Error(`${field} must be a valid ISO-8601 timestamp.`); e.statusCode = 400; throw e; } return date; }
function get(object, path) { return path.split('.').reduce((value, key) => value === undefined || value === null ? undefined : value[key], object); }
function value(record, path) { return get(record.body || record, path); }
function same(a, b) { return typeof a === typeof b && a === b; }
function typeKey(value) { return `${typeof value}:${JSON.stringify(value)}`; }
function minutesSince(oldTs, ts) { return Math.floor((ts.getTime() - oldTs.getTime()) / 60000); }
function inWindow(record, event, minutes) { return record.ts >= new Date(event.ts.getTime() - minutes * 60000) && record.ts <= event.ts; }
function latest(records) { return records.length ? [...records].sort((a, b) => a.seq - b.seq).at(-1) : undefined; }
function scoped(history, event, types, keyPath) { const key = value(event, keyPath); if (key === undefined || key === null) return undefined; return history.filter((item) => types.includes(item.type) && same(value(item, keyPath), key)); }
function dayDiff(dateText, eventTs) { const [year, month, day] = dateText.split('-').map(Number); const local = new Date(eventTs.getTime() + 6 * 3600000); return Math.floor((Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - Date.UTC(year, month - 1, day)) / 86400000); }

async function historyBefore(event) { return Event.find({ sessionId: event.sessionId, seq: { $lt: event.seq } }).sort({ seq: 1 }).lean(); }

async function feature(name, event, account, history) {
  const body = event.body;
  if (name.startsWith('event.')) return value(body, name.slice(6));
  if (name === 'account.balance') return MONEY_OUT_TYPES.has(event.type) ? account?.balance : undefined;
  if (name === 'txn.hour') return MONEY_OUT_TYPES.has(event.type) ? (event.ts.getUTCHours() + 6) % 24 : undefined;
  if (name === 'txn.geo_is_home') return MONEY_OUT_TYPES.has(event.type) && body.geo !== undefined ? body.geo === body.customer?.home_geo : undefined;
  if (name === 'txn.amount_pct_of_monthly_avg') return MONEY_OUT_TYPES.has(event.type) ? Math.floor(body.amount * 100 / Math.max(1, body.customer?.avg_monthly_out ?? 1)) : undefined;
  if (name === 'counterparty.is_new') return event.type === 'TRANSFER' ? body.counterparty?.first_seen === null : undefined;
  if (name === 'counterparty.first_seen_days') return event.type === 'TRANSFER' && typeof body.counterparty?.first_seen === 'string' ? dayDiff(body.counterparty.first_seen, event.ts) : undefined;
  if (name === 'counterparty.confirmed_fraud') return event.type === 'TRANSFER' ? Boolean(await FraudPayee.exists({ sessionId: event.sessionId, accountId: body.counterparty?.account_id })) : undefined;
  if (name === 'counterparty.mins_since_beneficiary_add') { if (event.type !== 'TRANSFER' || !body.customer?.id || !body.counterparty?.account_id) return undefined; const item = latest(history.filter((x) => x.type === 'BENEFICIARY_ADD' && same(value(x, 'customer.id'), body.customer.id) && same(value(x, 'beneficiary.account_id'), body.counterparty.account_id))); return item ? minutesSince(item.ts, event.ts) : undefined; }
  const customer = scoped(history, event, ['LOGIN', 'TRANSFER', 'MFS_CASHOUT', 'DEVICE_CHANGE', 'PASSWORD_RESET', 'SIM_SWAP', 'BENEFICIARY_ADD'], 'customer.id');
  const accountEvents = scoped(history, event, ['TRANSFER', 'MFS_CASHOUT', 'CARD_TXN', 'BILL_PAY'], 'account_id');
  const card = scoped(history, event, ['CARD_TXN'], 'card_id');
  const device = scoped(history, event, ['LOGIN', 'TRANSFER', 'MFS_CASHOUT', 'PASSWORD_RESET'], 'device_id');
  const payeeKey = body.counterparty?.account_id; const payee = payeeKey === undefined || payeeKey === null ? undefined : history.filter((x) => x.type === 'TRANSFER' && same(value(x, 'counterparty.account_id'), payeeKey));
  const windowed = (records, mins, predicate = () => true) => records === undefined ? undefined : records.filter((x) => inWindow(x, event, mins) && predicate(x));
  const count = (records, mins, predicate) => { const rows = windowed(records, mins, predicate); return rows === undefined ? undefined : rows.length; };
  const sum = (records, mins, predicate) => { const rows = windowed(records, mins, predicate); return rows === undefined ? undefined : rows.reduce((total, x) => total + (Number(x.body.amount) || 0), 0); };
  const max = (records, mins, predicate) => { const rows = windowed(records, mins, predicate); if (rows === undefined) return undefined; const values = rows.map((x) => x.body.amount).filter(Number.isInteger); return values.length ? Math.max(...values) : undefined; };
  const distinct = (records, mins, path, predicate = () => true) => { const rows = windowed(records, mins, predicate); return rows === undefined ? undefined : new Set(rows.map((x) => value(x, path)).filter((x) => x !== undefined && x !== null).map(typeKey)).size; };
  const priorValue = (records, predicate, path) => { const item = latest((records || []).filter(predicate)); return item ? value(item, path) : undefined; };
  const since = (records, predicate) => { const item = latest((records || []).filter(predicate)); return item ? minutesSince(item.ts, event.ts) : undefined; };
  if (name === 'f.agents_90m') return event.type === 'MFS_CASHOUT' ? distinct([...(accountEvents || []), { type: event.type, ts: event.ts, body }], 90, 'agent_id', (x) => x.type === 'MFS_CASHOUT') : undefined;
  if (name === 'f.bills_20m') return count(accountEvents, 20, (x) => x.type === 'BILL_PAY');
  if (name === 'f.card_30m') return count(card, 30); if (name === 'f.card_cnt_5m') return count(card, 5); if (name === 'f.card_count_10m') return count(card, 10); if (name === 'f.card_max_30m') return max(card, 30); if (name === 'f.card_txn_15m') return count(card, 15); if (name === 'f.small_card_10m') return count(card, 10, (x) => x.body.amount <= 100);
  if (name === 'f.card_max_120m') return event.type === 'CARD_TXN' ? max([...(card || []), { type: event.type, ts: event.ts, body }], 120) : undefined;
  if (name === 'f.cash_count_60m') return count(customer, 60, (x) => x.type === 'MFS_CASHOUT'); if (name === 'f.cash_max_45m') return max(accountEvents, 45, (x) => x.type === 'MFS_CASHOUT'); if (name === 'f.cashouts_10m') return count(accountEvents, 10, (x) => x.type === 'MFS_CASHOUT');
  if (name === 'f.cust_amt_60m') return sum(customer, 60, (x) => ['TRANSFER', 'LOGIN'].includes(x.type)); if (name === 'f.dev_big_60m') return count(device, 60, (x) => ['TRANSFER', 'MFS_CASHOUT'].includes(x.type) && x.body.amount >= 10000); if (name === 'f.dev_fail_30m') return count(device, 30, (x) => x.type === 'LOGIN' && x.body.success === false); if (name === 'f.dev_people_60m') return distinct(device, 60, 'customer.id', (x) => ['LOGIN', 'TRANSFER'].includes(x.type)); if (name === 'f.devices_60m') return distinct(customer, 60, 'device_id', (x) => x.type === 'LOGIN'); if (name === 'f.failed_25m') return count(customer, 25, (x) => x.type === 'LOGIN' && x.body.success === false);
  const failed = name.match(/^f\.failed_logins_(20|30|45|60)m$/); if (failed) return count(customer, Number(failed[1]), (x) => x.type === 'LOGIN' && x.body.success === false);
  if (name === 'f.last_memo') return priorValue(accountEvents, (x) => x.type === 'TRANSFER', 'memo'); if (name === 'f.last_out_memo') return priorValue(accountEvents, (x) => ['TRANSFER', 'MFS_CASHOUT'].includes(x.type), 'memo'); if (name === 'f.last_reset_method') return priorValue(customer, (x) => x.type === 'PASSWORD_RESET', 'method'); if (name === 'f.mins_since_device_change') return since(customer, (x) => x.type === 'DEVICE_CHANGE'); if (name === 'f.mins_since_fail') return since(customer, (x) => x.type === 'LOGIN' && x.body.success === false); if (name === 'f.mins_since_login') return since(customer, (x) => x.type === 'LOGIN' && x.body.success === true); if (name === 'f.mins_since_out') return since(accountEvents, (x) => MONEY_OUT_TYPES.has(x.type)); if (name === 'f.mins_since_reset') return since(customer, (x) => x.type === 'PASSWORD_RESET'); if (name === 'f.mins_since_sim_swap') return since(customer, (x) => x.type === 'SIM_SWAP'); if (name === 'f.new_device') return priorValue(customer, (x) => x.type === 'DEVICE_CHANGE', 'new_device_id');
  if (name === 'f.out_cnt_60m') return count(accountEvents, 60); const outCount = name.match(/^f\.out_count_(10|15|20|25|30)m$/); if (outCount) return count(accountEvents, Number(outCount[1])); if (name === 'f.out_new_sum_90m') return sum(accountEvents, 90, (x) => x.type === 'TRANSFER' && (x.body.counterparty?.first_seen === null || x.body.counterparty?.first_seen === undefined)); if (name === 'f.out_sum_30m_inc') return MONEY_OUT_TYPES.has(event.type) ? sum([...(accountEvents || []), { type: event.type, ts: event.ts, body }], 30) : undefined; const outSum = name.match(/^f\.out_sum_(15|30|60|90)m$/); if (outSum) return sum(accountEvents, Number(outSum[1]));
  if (name === 'f.payers_60m') return distinct(payee, 60, 'account_id'); if (name === 'f.senders_15m') return event.type === 'TRANSFER' ? distinct([...(payee || []), { type: event.type, ts: event.ts, body }], 15, 'account_id') : undefined; if (name === 'f.senders_to_cp_60m') return event.type === 'TRANSFER' ? distinct([...(payee || []), { type: event.type, ts: event.ts, body }], 60, 'account_id') : undefined; if (name === 'f.cp_senders_30m') return event.type === 'TRANSFER' ? distinct([...(payee || []), { type: event.type, ts: event.ts, body }], 30, 'account_id') : undefined; if (name === 'f.tr_max_60m') return max(accountEvents, 60, (x) => x.type === 'TRANSFER');
  return undefined;
}

async function factsFor(event, account, names) { const history = await historyBefore(event); const result = {}; for (const name of names) result[name] = (await feature(name, event, account, history)) ?? null; return result; }
module.exports = { asDate, get, historyBefore, factsFor };
