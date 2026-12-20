import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function load(path, modules = {}) {
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(path, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  vm.runInNewContext(code, { exports, require(name) {
    if (!(name in modules)) throw new Error('Missing test module ' + name);
    return modules[name];
  } });
  return exports;
}

/** The repository calls the actual shared storage adapter over a fake disk. */
export function mockLocalStorage(legacy) {
  return load('src/services/offline/local-storage.ts', {
    '@react-native-async-storage/async-storage': { __esModule: true, default: legacy.default ?? legacy },
    './local-storage-selection': load('src/services/offline/local-storage-selection.ts'),
    './local-storage-keys': load('src/services/offline/local-storage-keys.ts'),
  });
}

