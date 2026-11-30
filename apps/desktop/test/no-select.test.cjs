const test = require('node:test');
const assert = require('node:assert/strict');
const { NO_SELECT_CSS } = require('../no-select.cjs');

test('Text in der Oberfläche lässt sich nicht markieren', () => {
  assert.match(NO_SELECT_CSS, /body\s*\{[^}]*user-select:\s*none/);
});

test('Eingabefelder, Konsole und Code bleiben markierbar', () => {
  for (const sel of ['input', 'textarea', '[contenteditable]', 'pre', 'code']) {
    assert.ok(NO_SELECT_CSS.includes(sel), sel);
  }
  assert.match(NO_SELECT_CSS, /user-select:\s*text/);
});
