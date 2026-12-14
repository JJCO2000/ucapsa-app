import fs from 'node:fs';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const lock = JSON.parse(fs.readFileSync('package-lock.json', 'utf8'));

if (pkg.overrides?.['decode-uri-component'] !== '$decode-uri-component') {
  throw new Error('Patched decode-uri-component override is missing.');
}
if (pkg.overrides?.xcode?.uuid !== '11.1.1') {
  throw new Error('xcode must stay pinned to patched uuid 11.1.1.');
}
if (lock.packages?.['packages/decode-uri-component-compat/node_modules/upstream-decoder']?.version !== '0.5.1') {
  throw new Error('Patched URI decoder 0.5.1 is not locked.');
}
// xcode 4 uses Node's built-in randomUUID and no longer depends on uuid.
const xcodeMetadata = lock.packages?.['node_modules/xcode'];
if (xcodeMetadata?.version !== '4.0.0' || xcodeMetadata.dependencies?.uuid) {
  throw new Error('xcode 4 no-uuid dependency boundary changed.');
}
for (const [path, metadata] of Object.entries(lock.packages ?? {})) {
  if (path.endsWith('/uuid') && metadata.version !== '11.1.1') throw new Error('Unexpected uuid dependency: ' + path);
}

const decodeUriComponent = require('decode-uri-component');
if (typeof decodeUriComponent !== 'function') {
  throw new Error('CommonJS decoder compatibility wrapper is broken.');
}
if (decodeUriComponent('caf%C3%A9') !== 'café' || decodeUriComponent('%') !== '%') {
  throw new Error('Patched URI decoder changed query-string compatible behavior.');
}

const xcode = require('xcode');
if (!xcode || typeof xcode.project !== 'function') {
  throw new Error('xcode no longer loads after the uuid override.');
}

// Metro consumes the package's CommonJS default buffer reader.
const size = require('image-size').default(fs.readFileSync('assets/images/icon.png'));
assert.ok(size.width > 0 && size.height > 0, 'Metro image reader compatibility');
// react-native-svg uses css-select: verify parse/match semantics with patched css-what.
const css = require('css-select');
const { Element } = require('domhandler');
const rect = new Element('rect', { class:'selected', id:'first' }, []);
const circle = new Element('circle', { class:'other' }, []);
const svg = new Element('svg', {}, [rect, circle]);
rect.parent = svg; circle.parent = svg; rect.next = circle; circle.prev = rect;
for (const [selector, expected] of [
  ['rect.selected#first', rect], ['circle:not(.selected)', circle],
  ['rect + circle', circle], ['svg > rect:first-child', rect],
]) assert.deepEqual(css.selectAll(selector, [svg]), [expected]);
console.log('UCAPSA compatible dependency security overrides: PASS');
