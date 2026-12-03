const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const { mergeEvents } = require('../../libraries/inbox/merge-events.cjs');
const events = Array.from({length:10000}, (_, i) => ({
  tenant:'pilot', provider:i % 2 ? 'instagram':'facebook', account:'studio',
  eventId:String(i), threadId:String(Math.floor(i/5)), kind:'comment', text:'Fixture reply', at:i
}));
const batch = [...events.slice().reverse(), ...events];
const start = performance.now();
const merged = mergeEvents('pilot',batch);
const elapsed = performance.now()-start;
assert.equal(merged.length,events.length);
assert.deepEqual(merged.map(x=>x.eventId),events.map(x=>x.eventId));
console.log('20,000 input events, 10,000 unique replies, correct chronological order in '+elapsed.toFixed(1)+' ms (in-memory only)');
