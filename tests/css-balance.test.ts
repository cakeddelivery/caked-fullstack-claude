import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Two PRs appending to the end of ui.css can merge textually into each other and leave a block unclosed; the browser
 * then silently nests everything after it (14 Des 2026: the login/splash rules ended up inside a reduced-motion media query).
 */
describe('stylesheet braces', () => {
  for (const file of ['tokens.css', 'auth.css', 'ui.css', 'game.css']) {
    it(file + ' has balanced braces and never closes more than it opens', () => {
      const css = readFileSync('src/web/' + file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      let depth = 0;
      for (const char of css) {
        if (char === '{') depth += 1;
        else if (char === '}') { depth -= 1; expect(depth).toBeGreaterThanOrEqual(0); }
      }
      expect(depth).toBe(0);
    });
  }
});
