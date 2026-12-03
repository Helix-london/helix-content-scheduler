const {test} = require('node:test');
const assert = require('node:assert/strict');
process.env.TZ = 'UTC';
const {fromUtc, newDayjs, setUserTimezone, toPickerDate} = require('./load-typescript.cjs')(
  'apps/frontend/src/components/layout/set.timezone.tsx'
);
test('London calendar keeps local times across both clock changes', () => {
  setUserTimezone('Europe/London');
  for (const [wall, instant] of [
    ['2026-03-28T09:00', '2026-03-28T09:00:00.000Z'],
    ['2026-03-29T09:00', '2026-03-29T08:00:00.000Z'],
    ['2026-10-25T01:30', '2026-10-25T00:30:00.000Z'],
    ['2026-10-26T09:00', '2026-10-26T09:00:00.000Z'],
  ]) {
    assert.equal(newDayjs(wall).toISOString(), instant);
    assert.equal(fromUtc(instant).format('YYYY-MM-DDTHH:mm'), wall);
  }
  assert.equal(newDayjs('2026-03-29T01:30').format('HH:mm'), '02:30');
});
test('picker displays the selected zone even across UTC midnight', () => {
  setUserTimezone('Asia/Kathmandu');
  const date = toPickerDate(fromUtc('2026-12-03T19:00:00Z'));
  assert.equal(date.getDate(), 4);
  assert.equal(date.getHours(), 0);
  assert.equal(date.getMinutes(), 45);
});
