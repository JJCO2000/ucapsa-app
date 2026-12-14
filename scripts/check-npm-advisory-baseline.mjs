import { spawnSync } from 'node:child_process';

// 2026-12-14: fresh npm audit verified zero findings after patched dependency
// updates. Obsolete exceptions must not mask a regression (deepmerge/braces
// advisories were withdrawn; image-size and zod paths were remediated).
// This gate now requires a complete audit response and ZERO advisories.
const result = spawnSync('npm', ['audit', '--omit=dev', '--json'], {
  encoding: 'utf8',
  shell: process.platform === 'win32',
  maxBuffer: 16 * 1024 * 1024,
});
if (result.error || ![0, 1].includes(result.status)) {
  throw new Error('npm audit failed: ' + (result.error?.message ?? result.stderr ?? result.status));
}
let report;
try { report = JSON.parse(result.stdout); }
catch { throw new Error('npm audit output was not valid JSON.'); }
const counts = report?.metadata?.vulnerabilities;
const levels = ['info', 'low', 'moderate', 'high', 'critical', 'total'];
if (report?.error || !counts || !report.vulnerabilities || typeof report.vulnerabilities !== 'object' ||
    levels.some(key => !Number.isInteger(counts[key]) || counts[key] < 0)) {
  throw new Error('npm audit response incomplete; cannot certify dependency security.');
}
console.log('UCAPSA npm advisory diagnostic', JSON.stringify(counts));
if (result.status !== 0 || levels.some(key => counts[key] !== 0) || Object.keys(report.vulnerabilities).length !== 0) {
  throw new Error('Dependency security gate: new or unresolved vulnerabilities detected.');
}
console.log('UCAPSA npm advisory baseline: PASS (zero known vulnerabilities)');
