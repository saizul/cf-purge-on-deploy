// Verifies the CommonJS build loads through the package "exports" map and the CLI runs.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const lib = require('cf-purge-on-deploy');

assert.equal(typeof lib.createPlan, 'function');
assert.equal(lib.PLAN_LIMITS.enterprise.filesPerRequest, 500);
const bin = path.join(__dirname, '..', 'dist', 'esm', 'bin.js');
const out = execFileSync(process.execPath, [bin, '--version'], { encoding: 'utf8' });
assert.equal(out.trim(), lib.VERSION);
console.log('cjs ok');
