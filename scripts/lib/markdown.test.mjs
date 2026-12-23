import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { toHtml } from './markdown.mjs';

describe('toHtml', () => {
  it('converts the forms the privacy policy uses', () => {
    expect(toHtml('# A\n\nSome **bold**\nand `code`.')).toBe('<h1>A</h1>\n<p>Some <b>bold</b> and <code>code</code>.</p>');
    expect(toHtml('- one\n  more\n- two')).toBe('<ul><li>one more</li><li>two</li></ul>');
    expect(toHtml('1. x')).toBe('<ol><li>x</li></ol>');
    expect(toHtml('| a | b |\n| - | - |\n| 1 | 2 |'))
      .toBe('<table><thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>');
    expect(toHtml('[x](https://a.test/)')).toContain('<a href="https://a.test/"');
  });

  it('escapes HTML', () => {
    expect(toHtml('a <b> & c')).toBe('<p>a &lt;b&gt; &amp; c</p>');
  });

  it('leaves no Markdown behind in the policy itself', () => {
    const text = toHtml(readFileSync(new URL('../../PRIVACY.md', import.meta.url), 'utf8')).replace(/<[^>]+>/g, '');
    expect(text).not.toMatch(/\*\*|`|\]\(|^\|/m);
  });
});
