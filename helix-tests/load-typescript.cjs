const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');

module.exports = function loadTypescript(relativePath) {
  const source = path.resolve(__dirname, '..', relativePath);
  const loaded = new Module(source, module);
  loaded.paths = module.paths;
  const result = ts.transpileModule(fs.readFileSync(source, 'utf8'), {
    compilerOptions: {
      jsx: ts.JsxEmit.ReactJSX,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  });
  loaded._compile(result.outputText, source);
  return loaded.exports;
};
