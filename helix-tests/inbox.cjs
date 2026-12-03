const test = require('node:test');
const assert = require('node:assert/strict');
const { mergeEvents } = require('../libraries/inbox/merge-events.cjs');

test('scope redeliveries, preserve separate channels and ignore malformed events', () => {
  const comment = {tenant:'studio',provider:'instagram',account:'pilot',eventId:'1',threadId:'photo',kind:'comment',text:'Opening hours?',at:0};
  const facebook = {...comment,provider:'facebook'};
  const story = {...comment,kind:'story_reply',eventId:'2',threadId:'story',at:1};
  const events = [comment, facebook, story, comment, {...comment,tenant:'other'}, {...comment,at:1e20}, {...comment,kind:'email'}];
  const result = mergeEvents('studio', events);
  assert.deepEqual(result.map(x=>[x.provider,x.threadId]), [['facebook','photo'],['instagram','photo'],['instagram','story']]);
  assert.deepEqual(result, mergeEvents('studio', events.reverse()));
});
