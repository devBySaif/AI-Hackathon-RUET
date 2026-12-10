const KNOWN_FACTS = new Set(['account.balance', 'txn.hour', 'txn.geo_is_home', 'txn.amount_pct_of_monthly_avg', 'counterparty.is_new', 'counterparty.first_seen_days', 'counterparty.confirmed_fraud', 'counterparty.mins_since_beneficiary_add', 'f.agents_90m', 'f.bills_20m', 'f.card_30m', 'f.card_cnt_5m', 'f.card_count_10m', 'f.card_max_120m', 'f.card_max_30m', 'f.card_txn_15m', 'f.cash_count_60m', 'f.cash_max_45m', 'f.cashouts_10m', 'f.cp_senders_30m', 'f.cust_amt_60m', 'f.dev_big_60m', 'f.dev_fail_30m', 'f.dev_people_60m', 'f.devices_60m', 'f.failed_25m', 'f.last_memo', 'f.last_out_memo', 'f.last_reset_method', 'f.mins_since_device_change', 'f.mins_since_fail', 'f.mins_since_login', 'f.mins_since_out', 'f.mins_since_reset', 'f.mins_since_sim_swap', 'f.new_device', 'f.out_cnt_60m', 'f.out_new_sum_90m', 'f.out_sum_30m_inc', 'f.payers_60m', 'f.senders_15m', 'f.senders_to_cp_60m', 'f.small_card_10m', 'f.tr_max_60m']);
for (const n of [10, 15, 20, 25, 30]) KNOWN_FACTS.add(`f.out_count_${n}m`); for (const n of [15, 30, 60, 90]) KNOWN_FACTS.add(`f.out_sum_${n}m`); for (const n of [20, 30, 45, 60]) KNOWN_FACTS.add(`f.failed_logins_${n}m`);
function norm(text) { return String(text).toLowerCase().replace(/[’]/g, "'").replace(/[–—]/g, '-').replace(/\s+/g, ' '); }
function leaf(fact, op, value, index) { return { fact, op, value, index }; }
function quotedValues(text) { return [...text.matchAll(/"([^"]*)"/g)].map((m) => m[1]); }
const PLAIN_VALUES = new Map([
  ['mfs cash-out', 'MFS_CASHOUT'], ['card payment', 'CARD_TXN'], ['bill payment', 'BILL_PAY'],
  ['salary credit', 'SALARY_CREDIT'], ['remittance in', 'REMITTANCE_IN'], ['device change', 'DEVICE_CHANGE'],
  ['password reset', 'PASSWORD_RESET'], ['beneficiary add', 'BENEFICIARY_ADD'], ['sim swap', 'SIM_SWAP'],
  ['analyst verdict', 'ANALYST_VERDICT'], ['transfer', 'TRANSFER'], ['login', 'LOGIN'],
  ['npsb', 'NPSB'], ['beftn', 'BEFTN'], ['rtgs', 'RTGS'], ['internal', 'INTERNAL'],
  ['online', 'ONLINE'], ['pos', 'POS'], ['student', 'STUDENT'], ['salaried', 'SALARIED'],
  ['business', 'BUSINESS'], ['elderly', 'ELDERLY'], ['expat_family', 'EXPAT_FAMILY'],
  ['general', 'GENERAL'], ['fraud', 'FRAUD'], ['legit', 'LEGIT'], ['bd', 'BD'],
  ['18-25', '18-25'], ['26-35', '26-35'], ['36-45', '36-45'], ['46-59', '46-59'], ['60+', '60+'],
]);
function listValues(text) {
  const values = [];
  let rest = text;
  while (true) {
    rest = rest.replace(/^\s*(?::|,)?\s*/, '');
    if (rest.startsWith('and ')) rest = rest.slice(4).trimStart();
    let match = rest.match(/^"([^"]*)"/);
    if (match) values.push(match[1]);
    else if ((match = rest.match(/^the number\s+(-?\d+)/i))) values.push(Number(match[1]));
    else if ((match = rest.match(/^the string\s+"([^"]*)"/i))) values.push(match[1]);
    else if ((match = rest.match(/^(true|false|null)\b/i))) values.push(match[1].toLowerCase() === 'null' ? null : match[1].toLowerCase() === 'true');
    else if ((match = rest.match(/^-?\d+/))) values.push(Number(match[0]));
    else {
      const entry = [...PLAIN_VALUES].sort((a, b) => b[0].length - a[0].length).find(([phrase]) => rest.startsWith(phrase) && /^\s*(?:,|and\b|$)/.test(rest.slice(phrase.length)));
      if (!entry) return values;
      values.push(entry[1]);
      match = [entry[0]];
    }
    rest = rest.slice(match[0].length);
    const separator = rest.match(/^\s*(,|and\b)/);
    if (!separator) return values;
    rest = rest.slice(separator[0].length);
  }
}
function operator(clause) {
  const text = norm(clause);
  if (/^(?:customer )?age band\b.{0,45}\b(?:aged )?60 (?:or more|and over|plus)\b|^(?:customer )?age band\b.{0,45}\b60\+/.test(text)) return ['eq', '60+'];
  if (/\b(?:is|matches|equals?)\s+not\s+home\b|\bdoes not match (?:the )?home\b/.test(text)) return ['eq', false];
  if (/\b(?:is|matches|equals?)\s+(?:the )?home\b|\bmatches (?:the )?home\b/.test(text)) return ['eq', true];
  const operators = [];
  function collect(regex, op, parse) {
    const match = regex.exec(text);
    if (match) operators.push({ index: match.index, op, value: parse(match) });
  }
  collect(/is missing or null/, 'is_missing', () => null);
  collect(/contains any of these, ignoring case\s*:?\s*/, 'contains_any', (match) => listValues(clause.slice(match.index + match[0].length)));
  collect(/is one of\s*:?\s*/, 'in', (match) => listValues(clause.slice(match.index + match[0].length)));
  collect(/is none of(?: these)?\s*:?\s*/, 'not_in', (match) => listValues(clause.slice(match.index + match[0].length)));
  collect(/is not equal to|is something other than/, 'neq', (match) => scalar(clause.slice(match.index + match[0].length)));
  collect(/at least\s+(?:(?:the )?number\s+)?-?\d+|-?\d+\s+or more/, 'gte', (match) => comparisonValue(match[0]));
  collect(/no more than\s+-?\d+|-?\d+\s+or less/, 'lte', (match) => comparisonValue(match[0]));
  collect(/more than\s+-?\d+/, 'gt', (match) => comparisonValue(match[0]));
  collect(/less than\s+-?\d+/, 'lt', (match) => comparisonValue(match[0]));
  const equality = /\b(?:is|equals?|matches|was|were)\b/g;
  for (const match of text.matchAll(equality)) {
    const rest = text.slice(match.index + match[0].length);
    if (/^\s*(?:at least|no more than|more than|less than|not equal to|something other than|one of|none of|missing or null)\b/.test(rest)) continue;
    operators.push({ index: match.index, op: 'eq', value: scalar(clause.slice(match.index + match[0].length)) });
    break;
  }
  const first = operators.sort((a, b) => a.index - b.index)[0];
  return first ? [first.op, first.value] : ['eq', scalar(clause)];
}
function scalar(clause) {
  const t = norm(clause);
  if (/\btrue\b/.test(t)) return true;
  if (/\bfalse\b/.test(t)) return false;
  if (/\bnull\b/.test(t)) return null;
  const values = quotedValues(clause);
  if (values.length) return values[0];
  if (/^(?:customer )?age band\b.{0,45}\b(?:aged )?60\s*(?:or more|and over|plus)\b|^(?:customer )?age band\b.{0,45}\b60\+/.test(t)) return '60+';
  const ageBand = t.match(/\b(18-25|26-35|36-45|46-59)\b/);
  if (ageBand) return ageBand[1];
  const eventType = t.match(/\b(login|device change|sim swap|password reset|beneficiary add|transfer|mfs cash-out|card payment|bill payment|salary credit|remittance in|analyst verdict)\b/);
  if (eventType) return ({ 'login': 'LOGIN', 'device change': 'DEVICE_CHANGE', 'sim swap': 'SIM_SWAP', 'password reset': 'PASSWORD_RESET', 'beneficiary add': 'BENEFICIARY_ADD', 'transfer': 'TRANSFER', 'mfs cash-out': 'MFS_CASHOUT', 'card payment': 'CARD_TXN', 'bill payment': 'BILL_PAY', 'salary credit': 'SALARY_CREDIT', 'remittance in': 'REMITTANCE_IN', 'analyst verdict': 'ANALYST_VERDICT' })[eventType[1]];
  const enumValue = clause.match(/\b(NPSB|BEFTN|RTGS|INTERNAL|ONLINE|POS|STUDENT|SALARIED|BUSINESS|ELDERLY|EXPAT_FAMILY|GENERAL|FRAUD|LEGIT|BD)\b/);
  return enumValue ? enumValue[1] : numberOrScalar(clause);
}
function comparisonValue(clause) {
  const text = String(clause);
  const after = text.match(/(?:at least|no more than|more than|less than)\s+(?:(?:the )?number\s+)?(-?\d+)/i);
  if (after) return Number(after[1]);
  const before = text.match(/(-?\d+)\s+or\s+(?:more|less)\b/i);
  return before ? Number(before[1]) : numberOrScalar(clause);
}
function numberOrScalar(clause) { const found = String(clause).match(/(?:number )?(-?\d+)/); return found ? Number(found[1]) : scalarFallback(clause); }
function scalarFallback() { return null; }
function candidates(text) {
  const found = []; const add = (regex, make) => { for (const match of text.matchAll(regex)) { const item = make(match); if (item) { item.end = match.index + match[0].length; found.push(item); } } };
  add(/(?:failed to log in|failed logins?).{0,35}?(\d+) or more times?.{0,30}?(\d+) minutes/gi, (m) => leaf(`f.failed_logins_${m[2]}m`, 'gte', Number(m[1]), m.index));
  add(/(?:latest )?sim swap.{0,25}?(\d+) minutes ago or less|sim was swapped (\d+) minutes ago or less/gi, (m) => leaf('f.mins_since_sim_swap', 'lte', Number(m[1] || m[2]), m.index));
  add(/(?:payee|counterparty).{0,45}?(?:never paid|new)/gi, (m) => leaf('counterparty.is_new', 'eq', !/\bnot (?:a )?new\b/.test(norm(m[0])), m.index));
  add(/amount.{0,35}?(?:at least|is) (\d+) taka|amount (\d+) taka or more/gi, (m) => leaf('event.amount', 'gte', Number(m[1] || m[2]), m.index));
  add(/(?:at least )?(\d+) (?:or more )?outgoing payments?.{0,100}?in the (\d+) minutes/gi, (m) => leaf(`f.out_count_${m[2]}m`, 'gte', Number(m[1]), m.index));
  add(/(?:at least )?(\d+) (?:or more )?failed logins?.{0,80}?(?:in|during) (?:the )?(20|30|45|60) minutes/gi, (m) => leaf(`f.failed_logins_${m[2]}m`, 'gte', Number(m[1]), m.index));
  add(/(?:at least )?(\d+) (?:or more )?(?:bill payments?|card payments?|cash-outs?).{0,80}?(?:in|during) (?:the )?(5|10|15|20|30|45|60|90|120) minutes/gi, (m) => {
    const phrase = norm(m[0]);
    const window = Number(m[2]);
    const fact = phrase.includes('bill payment') && window === 20 ? 'f.bills_20m'
      : phrase.includes('card payment') && window === 5 ? 'f.card_cnt_5m'
        : phrase.includes('card payment') && window === 10 ? 'f.card_count_10m'
          : phrase.includes('card payment') && window === 15 ? 'f.card_txn_15m'
            : phrase.includes('card payment') && window === 30 ? 'f.card_30m'
              : phrase.includes('cash-out') && window === 10 ? 'f.cashouts_10m'
                : phrase.includes('cash-out') && window === 60 ? 'f.cash_count_60m'
                  : null;
    return fact ? leaf(fact, 'gte', Number(m[1]), m.index) : null;
  });
  const mappings = [
    [/account balance|available balance/gi, 'account.balance'], [/hour.{0,20}?(?:is|equals|at least|more than|less than|no more than)/gi, 'txn.hour'], [/geo.{0,20}?(?:is home|matches home|is not home)/gi, 'txn.geo_is_home'], [/percentage.{0,30}?monthly/gi, 'txn.amount_pct_of_monthly_avg'],     [/first paid.{0,25}?days/gi, 'counterparty.first_seen_days'],
    [/confirmed fraudster|confirmed fraud/gi, (m) => {
      const before = norm(text.slice(Math.max(0, m.index - 24), m.index));
      const after = norm(text.slice(m.index + m[0].length, m.index + m[0].length + 32));
      const negative = /\b(?:is|are|was|were) not(?: a)?\s*$/.test(before);
      const explicitFalse = /^\s*(?:is|equals?)\s+false\b/.test(after);
      return leaf('counterparty.confirmed_fraud', 'eq', !negative && !explicitFalse, m.index);
    }],
    [/beneficiary.{0,45}?minutes/gi, 'counterparty.mins_since_beneficiary_add'], [/different mfs agents?.{0,25}?90 minutes/gi, 'f.agents_90m'], [/bill payments?.{0,25}?20 minutes/gi, 'f.bills_20m'], [/card payments?.{0,25}?30 minutes/gi, 'f.card_30m'], [/card payments?.{0,25}?5 minutes/gi, 'f.card_cnt_5m'], [/card payments?.{0,25}?10 minutes/gi, 'f.card_count_10m'], [/largest card payment.{0,25}?120 minutes/gi, 'f.card_max_120m'], [/largest card payment.{0,25}?30 minutes/gi, 'f.card_max_30m'], [/card payments?.{0,25}?15 minutes/gi, 'f.card_txn_15m'], [/cash-outs?.{0,25}?60 minutes/gi, 'f.cash_count_60m'], [/largest mfs cash-out.{0,25}?45 minutes/gi, 'f.cash_max_45m'], [/cash-outs?.{0,25}?10 minutes/gi, 'f.cashouts_10m'], [/same device.{0,35}?big/gi, 'f.dev_big_60m'], [/failed logins?.{0,35}?same device/gi, 'f.dev_fail_30m'], [/different customers?.{0,35}?same device/gi, 'f.dev_people_60m'], [/different devices?.{0,35}?60 minutes/gi, 'f.devices_60m'], [/failed logins?.{0,25}?25 minutes/gi, 'f.failed_25m'], [/last transfer memo/gi, 'f.last_memo'], [/last outgoing memo/gi, 'f.last_out_memo'], [/last reset method/gi, 'f.last_reset_method'], [/since (?:the )?device change/gi, 'f.mins_since_device_change'], [/since (?:the )?failed login/gi, 'f.mins_since_fail'], [/since (?:the )?successful login/gi, 'f.mins_since_login'], [/since (?:the )?last outgoing/gi, 'f.mins_since_out'], [/since (?:the )?password reset/gi, 'f.mins_since_reset'], [/new device/gi, 'f.new_device'], [/outgoing payments?.{0,25}?60 minutes/gi, 'f.out_cnt_60m'], [/new payees?.{0,25}?90 minutes/gi, 'f.out_new_sum_90m'], [/outgoing sum.{0,25}?30 minutes.*including/gi, 'f.out_sum_30m_inc'], [/payers?.{0,25}?60 minutes/gi, 'f.payers_60m'], [/senders?.{0,25}?15 minutes/gi, 'f.senders_15m'], [/senders?.{0,25}?60 minutes/gi, 'f.senders_to_cp_60m'], [/small card payments?.{0,25}?10 minutes/gi, 'f.small_card_10m'], [/largest transfer.{0,25}?60 minutes/gi, 'f.tr_max_60m'],
    [/(?:sum|total amount).{0,90}?(?:same )?customer.{0,60}?(?:transfers? and logins?|logins? and transfers?).{0,45}?60 minutes/gi, 'f.cust_amt_60m'],
    [/(?:different|distinct).{0,45}?(?:sending )?(?:source )?accounts?.{0,70}?(?:same )?payee.{0,60}?30 minutes/gi, 'f.cp_senders_30m'],
    [/sum of (?:the )?(?:outgoing payments?|outgoing transactions?|money out).{0,80}?(?:in|over|during) (?:the )?(\d+) minutes/gi, (m) => `f.out_sum_${m[1]}m`],
    [/(?:transfer|payment) was made from (?:the )?customer'?s home (?:city|geo)/gi, 'txn.geo_is_home'],
  ];
  mappings.push(
    [/failed logins?.{0,45}?(20|30|45|60) minutes/gi, (m) => `f.failed_logins_${m[1]}m`],
    [/outgoing payments?.{0,35}?(10|15|20|25|30) minutes/gi, (m) => `f.out_count_${m[1]}m`],
    [/sum of (?:the )?(?:outgoing payments?|outgoing transactions?|money out).{0,80}?(?:in|over|during) (?:the )?(15|30|60|90) minutes/gi, (m) => `f.out_sum_${m[1]}m`],
  );
  for (const [regex, fact] of mappings) add(regex, (m) => { const nearby = text.slice(m.index, Math.min(text.length, m.index + 180)); const [op, val] = operator(nearby); const mapped = typeof fact === 'function' ? fact(m) : fact; return mapped && typeof mapped === 'object' && 'fact' in mapped ? mapped : leaf(mapped, op, val, m.index); });
  const eventFields = [
    [/\bamount\b/gi, 'event.amount'],
    [/\b(?:transaction|event) type\b/gi, 'event.type'],
    [/\btransfer rail\b/gi, 'event.rail'],
    [/\bmemo\b/gi, (m) => /\blast (?:transfer|outgoing) $/.test(text.slice(Math.max(0, m.index - 16), m.index)) ? null : (() => { const [op, val] = operator(text.slice(m.index, m.index + 150)); return leaf('event.memo', op, val, m.index); })()],
    [/\bsource account(?: id)?\b|\bcustomer account(?: id)?\b/gi, 'event.account_id'],
    [/\bcustomer (?:identifier|id)\b/gi, 'event.customer.id'],
    [/\bcustomer segment\b/gi, 'event.customer.segment'],
    [/\bcustomer age band\b|\bage band\b/gi, 'event.customer.age_band'],
    [/\baccount age(?: in days)?\b/gi, 'event.customer.account_age_days'],
    [/\blast active(?: days)?\b/gi, 'event.customer.last_active_days'],
    [/\baverage monthly outgoing(?: amount)?\b/gi, 'event.customer.avg_monthly_out'],
    [/\bcustomer'?s usual (?:city|district)\b|\bcustomer'?s home (?:city|district)\b/gi, 'event.customer.home_geo'],
    [/\b(?:event|transaction) geo(?:graphy)?\b/gi, 'event.geo'],
    [/\bdevice used\b|\bdevice identifier\b/gi, 'event.device_id'],
    [/\bpayee (?:account|account id)\b|\bcounterparty account(?: id)?\b/gi, 'event.counterparty.account_id'],
    [/\bpayee bank\b|\bcounterparty bank\b/gi, 'event.counterparty.bank'],
    [/\bpayee name\b|\bcounterparty name\b/gi, 'event.counterparty.name'],
    [/\bfirst payment date\b|\bfirst seen date\b|\bdate this customer first paid this payee\b/gi, 'event.counterparty.first_seen'],
    [/\bagent identifier\b|\bagent id\b/gi, 'event.agent_id'],
    [/\bcard identifier\b|\bcard id\b/gi, 'event.card_id'],
    [/\bmerchant identifier\b|\bmerchant id\b/gi, 'event.merchant.id'],
    [/\bmerchant category\b/gi, 'event.merchant.category'],
    [/\bmerchant country\b/gi, 'event.merchant.country'],
    [/\bentry mode\b|\bhow the card was used\b/gi, 'event.entry_mode'],
    [/\bbiller category\b|\bkind of bill\b/gi, 'event.biller_category'],
    [/\bsalary source\b|\bwho paid the salary\b/gi, 'event.source'],
    [/\bremittance source country\b|\bwhere the remittance came from\b/gi, 'event.source_country'],
    [/\breset method\b|\bhow the password was reset\b/gi, 'event.method'],
    [/\bwhether (?:the )?login (?:worked|succeeded|was successful)\b|\blogin success\b/gi, 'event.success'],
    [/\bdevice before (?:the )?change\b/gi, 'event.old_device_id'],
    [/\bdevice after (?:the )?change\b/gi, 'event.new_device_id'],
    [/\bsaved beneficiary account\b|\baccount saved as a payee\b/gi, 'event.beneficiary.account_id'],
    [/\bsaved beneficiary bank\b/gi, 'event.beneficiary.bank'],
    [/\bsaved beneficiary name\b/gi, 'event.beneficiary.name'],
    [/\bverdict reference sequence\b|\bsequence being reviewed\b/gi, 'event.ref_seq'],
    [/\banalyst verdict\b/gi, 'event.verdict'],
  ];
  for (const [regex, fact] of eventFields) add(regex, (m) => { if (typeof fact === 'function') return fact(m); const [op, val] = operator(text.slice(m.index, m.index + 150)); return leaf(fact, op, val, m.index); });
  const ordered = found.sort((a, b) => a.index - b.index || b.end - a.end);
  return ordered.filter((item, index, items) => {
    const previous = items.slice(0, index).reverse().find((candidate) => candidate.fact === item.fact);
    return !previous || item.index >= previous.end;
  });
}
function asAll(terms) { return terms.length === 1 ? terms[0] : { all: terms }; }
function stripOffsets({ index, end, ...item }) { return item; }
function groupedTerms(leaves, text, marker, groupType) {
  const markerAt = norm(text).indexOf(marker);
  if (markerAt < 0) return null;
  const start = leaves.findIndex((item) => item.index >= markerAt);
  if (start < 0) return null;
  let end = start;
  while (end + 1 < leaves.length) {
    const between = norm(text.slice(leaves[end].end, leaves[end + 1].index));
    if (!/\bor\b(?!\s+(?:more|less)\b)/.test(between)) break;
    end += 1;
  }
  const group = { [groupType]: leaves.slice(start, end + 1).map(stripOffsets) };
  return { before: leaves.slice(0, start).map(stripOffsets), group, after: leaves.slice(end + 1).map(stripOffsets) };
}
function condition(text) {
  const leaves = candidates(text);
  const terms = leaves.map(stripOffsets);
  const lower = norm(text);
  if (!terms.length) {
    if (lower.includes('all of an empty list of conditions')) return { all: [] };
    if (lower.includes('any one of an empty list of conditions')) return { any: [] };
    return { fact: '__unrecognized_rule_condition__', op: 'eq', value: true };
  }
  const notAt = lower.indexOf('it is not the case that');
  if (notAt >= 0) {
    const either = groupedTerms(leaves.filter((item) => item.index >= notAt), text, 'either ', 'any');
    const anyList = groupedTerms(leaves.filter((item) => item.index >= notAt), text, 'any one of these', 'any');
    const grouped = either || anyList;
    if (grouped) {
      const before = leaves.filter((item) => item.index < notAt).map(stripOffsets);
      return asAll([...before, { not: grouped.group }, ...grouped.after]);
    }
    const before = leaves.filter((item) => item.index < notAt).map(stripOffsets);
    const after = leaves.filter((item) => item.index >= notAt).map(stripOffsets);
    return asAll([...before, { not: asAll(after) }]);
  }
  const either = groupedTerms(leaves, text, 'either ', 'any');
  if (either) return asAll([...either.before, either.group, ...either.after]);
  if (lower.includes('any one of these')) return { any: terms };
  return asAll(terms);
}
function compileRule(rule) { const text = rule.text || ''; const lower = norm(text); const outcomeText = lower.replace(/"[^"]*"/g, ''); const decision = outcomeText.includes('decline it') ? 'DECLINE' : outcomeText.includes('hold it') ? 'HOLD' : 'APPROVE'; const reason = outcomeText.includes('account takeover') ? 'ACCOUNT_TAKEOVER' : outcomeText.includes('mule activity') ? 'MULE_ACTIVITY' : outcomeText.includes('social engineering scam') ? 'SOCIAL_ENGINEERING_SCAM' : outcomeText.includes('card testing') ? 'CARD_TESTING' : outcomeText.includes('dormant reactivation') ? 'DORMANT_REACTIVATION' : 'NONE'; const when = condition(text); const readFacts = [...new Set(candidates(text).map((x) => x.fact))]; return { id: rule.id, priority: rule.priority, enabled: rule.enabled, when, then: { decision, reason, freeze: decision === 'DECLINE' && outcomeText.includes('freeze the account') }, stop: outcomeText.includes("don't check any further rules") || outcomeText.includes('do not check any further rules'), readFacts }; }
function compileRuleset(ruleset) { return (ruleset.rules || []).map(compileRule); }
module.exports = { KNOWN_FACTS, compileRuleset };
