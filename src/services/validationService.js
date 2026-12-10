const TYPES = new Set(['SESSION_START', 'SESSION_END', 'LOGIN', 'SIM_SWAP', 'DEVICE_CHANGE', 'PASSWORD_RESET', 'BENEFICIARY_ADD', 'TRANSFER', 'MFS_CASHOUT', 'CARD_TXN', 'BILL_PAY', 'SALARY_CREDIT', 'REMITTANCE_IN', 'RULES_UPDATE', 'ANALYST_VERDICT']);
const REQUIRED = {
  SESSION_START: ['config'], SESSION_END: [], LOGIN: ['customer', 'device_id', 'geo', 'success'], SIM_SWAP: ['customer'], DEVICE_CHANGE: ['customer', 'old_device_id', 'new_device_id'], PASSWORD_RESET: ['customer', 'device_id', 'method'], BENEFICIARY_ADD: ['customer', 'beneficiary'], TRANSFER: ['customer', 'account_id', 'amount', 'rail', 'device_id', 'geo', 'counterparty'], MFS_CASHOUT: ['customer', 'account_id', 'amount', 'agent_id', 'geo'], CARD_TXN: ['customer', 'account_id', 'amount', 'card_id', 'merchant', 'entry_mode'], BILL_PAY: ['customer', 'account_id', 'amount', 'biller_category'], SALARY_CREDIT: ['customer', 'account_id', 'amount', 'source'], REMITTANCE_IN: ['customer', 'account_id', 'amount', 'source_country'], RULES_UPDATE: ['rules'], ANALYST_VERDICT: ['ref_seq', 'verdict'],
};
const SEGMENTS = new Set(['STUDENT', 'SALARIED', 'BUSINESS', 'ELDERLY', 'EXPAT_FAMILY', 'GENERAL']);
const AGE_BANDS = new Set(['18-25', '26-35', '36-45', '46-59', '60+']);

function problem(code, statusCode) { const err = new Error(code); err.code = code; err.statusCode = statusCode; return err; }
function isObject(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function required(value, field, allowNull = false) { if (value[field] === undefined || (!allowNull && value[field] === null)) throw problem('MISSING_FIELD', 400); }
function invalidUnless(condition) { if (!condition) throw problem('INVALID_FIELD', 400); }
function validDateParts(year, month, day) { const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0); const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]; return month >= 1 && month <= 12 && day >= 1 && day <= days[month - 1]; }
function isTimestamp(value) { if (typeof value !== 'string') return false; const match = value.match(/^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)\+06:00$/); return Boolean(match && validDateParts(Number(match[1]), Number(match[2]), Number(match[3])) && Number(match[4]) < 24 && Number(match[5]) < 60 && Number(match[6]) < 60); }
function isCalendarDate(value) { if (typeof value !== 'string') return false; const match = value.match(/^(\d{4})-(\d\d)-(\d\d)$/); return Boolean(match && validDateParts(Number(match[1]), Number(match[2]), Number(match[3]))); }
function string(value) { invalidUnless(typeof value === 'string'); }
function strings(object, fields) { for (const field of fields) string(object[field]); }

function validateCustomer(customer) {
  if (!isObject(customer)) throw problem('INVALID_FIELD', 400);
  for (const key of ['id', 'segment', 'age_band', 'account_age_days', 'last_active_days', 'avg_monthly_out', 'home_geo']) required(customer, key);
  strings(customer, ['id', 'segment', 'age_band', 'home_geo']);
  invalidUnless(SEGMENTS.has(customer.segment) && AGE_BANDS.has(customer.age_band));
  invalidUnless(Number.isInteger(customer.account_age_days) && customer.account_age_days >= 0);
  invalidUnless(Number.isInteger(customer.last_active_days) && customer.last_active_days >= 0);
  invalidUnless(Number.isInteger(customer.avg_monthly_out) && customer.avg_monthly_out >= 0);
}

function validateConfig(config) {
  if (!isObject(config)) throw problem('INVALID_FIELD', 400);
  for (const key of ['night_start', 'night_end', 'hold_capacity_per_hour', 'gap_timeout_ms', 'accounts', 'rules']) required(config, key);
  invalidUnless(isTimestamp(config.night_start) && isTimestamp(config.night_end) && new Date(config.night_end) >= new Date(config.night_start));
  invalidUnless(Number.isInteger(config.hold_capacity_per_hour) && config.hold_capacity_per_hour >= 0);
  invalidUnless(Number.isInteger(config.gap_timeout_ms) && config.gap_timeout_ms > 0);
  invalidUnless(Array.isArray(config.accounts) && isObject(config.rules));
  for (const account of config.accounts) {
    if (!isObject(account)) throw problem('INVALID_FIELD', 400);
    for (const field of ['account_id', 'customer_id', 'balance']) required(account, field);
    strings(account, ['account_id', 'customer_id']);
    invalidUnless(Number.isInteger(account.balance) && account.balance >= 0);
  }
}

function validateEnvelope(event) {
  if (!isObject(event)) throw problem('MALFORMED_JSON', 400);
  for (const key of ['session_id', 'seq', 'type', 'ts', 'received_at']) required(event, key);
  invalidUnless(typeof event.session_id === 'string' && event.session_id.length > 0);
  invalidUnless(Number.isInteger(event.seq) && event.seq >= 1 && typeof event.type === 'string');
  invalidUnless(isTimestamp(event.ts) && isTimestamp(event.received_at) && new Date(event.received_at) >= new Date(event.ts));
  if (!TYPES.has(event.type)) throw problem('UNKNOWN_TYPE', 400);
  for (const field of REQUIRED[event.type]) required(event, field);

  if (event.type === 'SESSION_START') validateConfig(event.config);
  if (event.type === 'RULES_UPDATE' && !isObject(event.rules)) throw problem('INVALID_FIELD', 400);
  if (REQUIRED[event.type].includes('customer')) validateCustomer(event.customer);
  if (['TRANSFER', 'MFS_CASHOUT', 'CARD_TXN', 'BILL_PAY', 'SALARY_CREDIT', 'REMITTANCE_IN'].includes(event.type)) invalidUnless(Number.isInteger(event.amount) && event.amount > 0);

  if (['LOGIN', 'TRANSFER', 'MFS_CASHOUT'].includes(event.type)) strings(event, ['geo']);
  if (['LOGIN', 'TRANSFER', 'PASSWORD_RESET'].includes(event.type)) strings(event, ['device_id']);
  if (['TRANSFER', 'MFS_CASHOUT', 'CARD_TXN', 'BILL_PAY', 'SALARY_CREDIT', 'REMITTANCE_IN'].includes(event.type)) strings(event, ['account_id']);
  if (event.type === 'LOGIN') invalidUnless(typeof event.success === 'boolean');
  if (event.type === 'SIM_SWAP' && !isObject(event.customer)) throw problem('INVALID_FIELD', 400);
  if (event.type === 'DEVICE_CHANGE') strings(event, ['old_device_id', 'new_device_id']);
  if (event.type === 'PASSWORD_RESET') string(event.method);
  if (event.type === 'MFS_CASHOUT') string(event.agent_id);
  if (event.type === 'CARD_TXN') {
    string(event.card_id);
    invalidUnless(['ONLINE', 'POS'].includes(event.entry_mode));
  }
  if (event.type === 'BILL_PAY') string(event.biller_category);
  if (event.type === 'SALARY_CREDIT') string(event.source);
  if (event.type === 'REMITTANCE_IN') string(event.source_country);
  if (event.type === 'TRANSFER') {
    invalidUnless(['NPSB', 'BEFTN', 'RTGS', 'INTERNAL'].includes(event.rail));
    if (!isObject(event.counterparty)) throw problem('INVALID_FIELD', 400);
    for (const field of ['account_id', 'bank', 'name']) required(event.counterparty, field);
    required(event.counterparty, 'first_seen', true);
    strings(event.counterparty, ['account_id', 'bank', 'name']);
    invalidUnless(event.counterparty.first_seen === null || isCalendarDate(event.counterparty.first_seen));
  }
  if (event.type === 'BENEFICIARY_ADD') {
    if (!isObject(event.beneficiary)) throw problem('INVALID_FIELD', 400);
    for (const field of ['account_id', 'bank', 'name']) required(event.beneficiary, field);
    strings(event.beneficiary, ['account_id', 'bank', 'name']);
  }
  if (event.type === 'CARD_TXN') {
    if (!isObject(event.merchant)) throw problem('INVALID_FIELD', 400);
    for (const field of ['id', 'category', 'country']) required(event.merchant, field);
    strings(event.merchant, ['id', 'category', 'country']);
  }
  if (event.type === 'ANALYST_VERDICT') {
    invalidUnless(Number.isInteger(event.ref_seq) && event.ref_seq >= 1 && event.ref_seq < event.seq);
    invalidUnless(['FRAUD', 'LEGIT'].includes(event.verdict));
  }
  if (['TRANSFER', 'MFS_CASHOUT'].includes(event.type) && event.memo !== undefined && event.memo !== null) string(event.memo);
  return event;
}

module.exports = { TYPES, problem, validateEnvelope };
