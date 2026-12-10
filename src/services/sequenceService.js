const Session = require('../models/Session'); const Event = require('../models/Event'); const { processOrdered, info } = require('./eventService'); const { validateEnvelope, problem } = require('./validationService'); const { stableJson } = require('../utils/stableJson');
const states = new Map();
const stateLoads = new Map();
const starting = new Map();
async function persist(event, response) { const record = info(event); await Event.create({ ...record, body: event, response }); }
async function stateFor(sessionId) {
  if (states.has(sessionId)) return states.get(sessionId);
  if (stateLoads.has(sessionId)) return stateLoads.get(sessionId);
  const load = (async () => {
    const session = await Session.findOne({ sessionId });
    if (!session) throw problem('UNKNOWN_SESSION', 400);
    const state = { nextSeq: session.nextSeq || 2, queue: new Map(), draining: false, timer: null, gapTimeoutMs: session.gapTimeoutMs || 1500 };
    states.set(sessionId, state);
    return state;
  })();
  stateLoads.set(sessionId, load);
  try { return await load; } finally { if (stateLoads.get(sessionId) === load) stateLoads.delete(sessionId); }
}
function clearTimer(state) { if (state.timer) { clearTimeout(state.timer); state.timer = null; } }
function scheduleGap(sessionId, state) { if (state.timer || !state.queue.size) return; state.timer = setTimeout(async () => { state.timer = null; if (!state.queue.has(state.nextSeq) && state.queue.size) { state.nextSeq = Math.min(...state.queue.keys()); await Session.updateOne({ sessionId }, { $set: { nextSeq: state.nextSeq } }); } drain(sessionId, state); }, state.gapTimeoutMs); }
async function drain(sessionId, state) { if (state.draining) return; state.draining = true; try { while (state.queue.has(state.nextSeq)) { clearTimer(state); const entry = state.queue.get(state.nextSeq); let advancesSequence = true; let response; try { response = await processOrdered(entry.event); await persist(entry.event, response); } catch (err) { entry.reject(err); if (err.statusCode === 400) advancesSequence = false; } state.queue.delete(entry.event.seq); if (!advancesSequence) break; state.nextSeq += 1; await Session.updateOne({ sessionId }, { $set: { nextSeq: state.nextSeq } }); if (response !== undefined) entry.resolve(response); } if (state.queue.size) scheduleGap(sessionId, state); } finally { state.draining = false; } }
async function decide(event) { validateEnvelope(event); const existing = await Event.findOne({ sessionId: event.session_id, seq: event.seq }).lean(); if (existing) { if (stableJson(existing.body) !== stableJson(event)) throw problem('PAYLOAD_MISMATCH', 409); return existing.response; }
  if (event.type === 'SESSION_START') {
    if (event.seq !== 1) throw problem('INVALID_FIELD', 400);
    const pending = starting.get(event.session_id);
    if (pending) {
      if (stableJson(pending.event) !== stableJson(event)) throw problem('PAYLOAD_MISMATCH', 409);
      return pending.promise;
    }
    const promise = (async () => {
      const session = await Session.findOne({ sessionId: event.session_id });
      if (session) throw problem('PAYLOAD_MISMATCH', 409);
      const response = await processOrdered(event);
      await persist(event, response);
      states.set(event.session_id, { nextSeq: 2, queue: new Map(), draining: false, timer: null, gapTimeoutMs: event.config.gap_timeout_ms });
      return response;
    })();
    starting.set(event.session_id, { event, promise });
    try { return await promise; } finally { if (starting.get(event.session_id)?.promise === promise) starting.delete(event.session_id); }
  }
  const state = await stateFor(event.session_id);
  if (event.seq < state.nextSeq) {
    const completed = await Event.findOne({ sessionId: event.session_id, seq: event.seq }).lean();
    if (completed) {
      if (stableJson(completed.body) !== stableJson(event)) throw problem('PAYLOAD_MISMATCH', 409);
      return completed.response;
    }
    throw problem('STALE_SEQ', 409);
  }
  const waiting = state.queue.get(event.seq); if (waiting) { if (stableJson(waiting.event) !== stableJson(event)) throw problem('PAYLOAD_MISMATCH', 409); return waiting.promise; }
  let resolve; let reject; const promise = new Promise((ok, no) => { resolve = ok; reject = no; }); state.queue.set(event.seq, { event, promise, resolve, reject }); drain(event.session_id, state); if (event.seq > state.nextSeq) scheduleGap(event.session_id, state); return promise; }
module.exports = { decide };
