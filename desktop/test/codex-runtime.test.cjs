'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {bundledCLI} = require('../lib/codex-app.cjs');

test('bundled CLI discovery requires a real app layout and existing runtime', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wishtoken-runtime-'));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  const app = path.join(root, 'Codex.exe');
  fs.writeFileSync(app, 'synthetic app');
  assert.equal(bundledCLI(app, 'win32'), '');
  fs.mkdirSync(path.join(root, 'resources'));
  fs.writeFileSync(path.join(root, 'resources', 'app.asar'), 'synthetic metadata');
  assert.equal(bundledCLI(app, 'win32'), '');
  const binary = path.join(root, 'resources', 'codex.exe');
  fs.writeFileSync(binary, 'synthetic runtime');
  assert.equal(bundledCLI(app, 'win32'), binary);
  assert.equal(bundledCLI('Codex.exe', 'win32'), '');
});
