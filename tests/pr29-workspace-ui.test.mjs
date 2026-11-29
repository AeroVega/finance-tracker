import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';

// The PR29 dashboard tests covered js/app.js and js/workspace-navigation.js, the
// first-generation app removed on 2026-11-29. What remains checks the retained
// developer tools share the static theme.
test('shared static theme covers every retained tool and guarded navigation targets', () => {
  for (const name of readdirSync(new URL('../prototype/', import.meta.url)).filter(name => name.endsWith('.html'))) {
    const html = readFileSync(new URL('../prototype/' + name, import.meta.url), 'utf8');
    assert.match(html, /href="\.\/tools.css"/, name);
    const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
    assert.equal(new Set(ids).size, ids.length, name + ' has unique IDs');
    assert.match(html, /tool-navigation/, name);
    assert.doesNotMatch(html, /tailwind|fonts\.googleapis|analytics/, name);
  }
  const hub = readFileSync(new URL('../prototype/index.html', import.meta.url), 'utf8');
  assert.match(hub, /session-coordination-test.html/);
  assert.doesNotMatch(hub, /pr25-acceptance|pr28-import|synthetic-year.html|local-preview.html/);
  assert.equal(existsSync(new URL('../docs/archive/MODERN_UI_EXPLORATION.md', import.meta.url)), true);
  assert.match(readFileSync(new URL('../design-system.css', import.meta.url), 'utf8'), /\[hidden\]\s*\{\s*display:\s*none\s*!important/);
});
