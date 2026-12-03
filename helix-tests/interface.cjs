const { test } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const {renderToStaticMarkup} = require('react-dom/server');
const SchedulerStart = require('./load-component.cjs');
function render(connectedCount) {
  return renderToStaticMarkup(React.createElement(SchedulerStart, {
    connectedCount, connectControl:'Connect control', composeControl:'Compose control'
  }));
}
test('first visit exposes the connection control', () => {
  const html = render(0);
  assert.match(html,/aria-expanded="true"/);
  assert.match(html,/Connect control/);
  assert.doesNotMatch(html,/Compose control/);
});
test('returning users retain calendar space and get the composer', () => {
  const html = render(2);
  assert.match(html,/aria-expanded="false"/);
  assert.match(html,/Compose control/);
  assert.match(html,/2 channels connected/);
});
