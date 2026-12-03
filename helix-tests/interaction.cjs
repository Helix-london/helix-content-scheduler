const {test} = require('node:test');
const assert = require('node:assert/strict');
const {JSDOM} = require('jsdom');
const React = require('react');
const SchedulerStart = require('./load-component.cjs');

test('users can connect, collapse and reopen the composer entry', async () => {
  const dom = new JSDOM('<main></main>');
  global.window = dom.window;
  global.document = dom.window.document;
  global.IS_REACT_ACT_ENVIRONMENT = true;
  const {createRoot} = require('react-dom/client');
  const root = createRoot(document.querySelector('main'));
  let composeCalls = 0;
  function Workspace() {
    const [count, setCount] = React.useState(0);
    return React.createElement(SchedulerStart, {
      connectedCount: count,
      connectControl: React.createElement('button', {id:'connect',onClick:()=>setCount(1)}, 'Connect'),
      composeControl: React.createElement('button', {id:'compose',onClick:()=>composeCalls++}, 'Compose')
    });
  }
  try {
    await React.act(()=>root.render(React.createElement(Workspace)));
    await React.act(()=>document.querySelector('#connect').click());
    assert.match(document.querySelector('section').textContent,/1 channel connected/);
    const toggle = document.querySelector('[aria-controls]');
    const panel = document.getElementById(toggle.getAttribute('aria-controls'));
    await React.act(()=>toggle.click());
    assert.equal(panel.hidden,true);
    await React.act(()=>toggle.click());
    assert.equal(panel.hidden,false);
    await React.act(()=>document.querySelector('#compose').click());
    assert.equal(composeCalls,1);
  } finally {
    await React.act(()=>root.unmount());
    dom.window.close();
    delete global.document;
    delete global.window;
    delete global.IS_REACT_ACT_ENVIRONMENT;
  }
});
