import fs from 'node:fs';

const floors = {
  'brace-expansion': '5.0.12',
  'moment': '2.31.0',
  'baseline-browser-mapping': '2.11.0',
  'browserslist': '4.28.7',
  'js-yaml': '4.3.2',
  'node-forge': '1.4.5',
  glob: '14.0.9',
  minimatch: '11.0.13',
  'cross-spawn': '7.1.2',
  'image-size': '2.3.0',
  'css-what': '8.1.0',
  terser: '5.51.4',
};

function parts(version) {
  return version.split('-')[0].split('.').map((part) => Number.parseInt(part, 10) || 0);
}

function gte(actual, minimum) {
  const a = parts(actual);
  const b = parts(minimum);
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    if (av > bv) return true;
    if (av < bv) return false;
  }
  return true;
}

const lock = JSON.parse(fs.readFileSync('package-lock.json', 'utf8'));
for (const [name, minimum] of Object.entries(floors)) {
  const matches = Object.entries(lock.packages ?? {}).filter(([path]) => path.endsWith('/' + name));
  if (!matches.length) throw new Error('No locked package found for security floor: ' + name);
  for (const [path, metadata] of matches) {
    const installed = JSON.parse(fs.readFileSync(path + '/package.json', 'utf8')).version;
    if (installed !== metadata.version || !gte(installed, minimum)) {
      throw new Error('Vulnerable or inconsistent transitive dependency: ' + path + '@' + installed + ', requires >= ' + minimum);
    }
    console.log(path + ': ' + installed + ' (>= ' + minimum + ')');
  }
}
for (const [path, metadata] of Object.entries(lock.packages ?? {}).filter(([p]) => p.endsWith('/ws'))) {
  const minimum = metadata.version.startsWith('7.') ? '7.5.15' : metadata.version.startsWith('8.') ? '8.23.2' : null;
  const installed = JSON.parse(fs.readFileSync(path + '/package.json', 'utf8')).version;
  if (!minimum || installed !== metadata.version || !gte(installed, minimum)) throw new Error('Unreviewed ws version: ' + path + '@' + installed);
}
console.log('UCAPSA compatible transitive security floors: PASS');
