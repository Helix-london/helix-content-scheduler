const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const root = path.resolve(__dirname, '..');
const source = path.join(root,'apps/frontend/src/components/launches/scheduler-start.tsx');
const React = require('react');
const {renderToStaticMarkup} = require('react-dom/server');
const ts = require('typescript');
const moduleUnderTest = new Module(source, module);
moduleUnderTest.paths = module.paths;
moduleUnderTest._compile(ts.transpileModule(fs.readFileSync(source,'utf8'), {compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true}}).outputText,source);
function render(connectedCount) {
  return renderToStaticMarkup(React.createElement(moduleUnderTest.exports.SchedulerStart, {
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
