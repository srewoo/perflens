// The small part of Markdown that PRIVACY.md uses, as HTML: headings, paragraphs, lists,
// tables, bold, code and links. Input is a file in this repository, never page content.

const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const inline = (s) => escape(s)
  .replace(/`([^`]+)`/g, '<code>$1</code>')
  .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
  .replace(/\[([^\]]+)\]\((https:[^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');

const row = (line, tag) => `<tr>${line.replace(/^\||\|$/g, '').split('|')
  .map((cell) => `<${tag}>${inline(cell.trim())}</${tag}>`).join('')}</tr>`;

/** List items, joining the lines each one wraps over. */
const items = (lines, marker) => lines.reduce((all, line) => {
  if (marker.test(line)) all.push(line.replace(marker, ''));
  else all[all.length - 1] += ` ${line.trim()}`;
  return all;
}, []).map((text) => `<li>${inline(text)}</li>`).join('');

export function toHtml(markdown) {
  return markdown.trim().split(/\n{2,}/).map((block) => {
    const lines = block.split('\n');
    const heading = /^(#{1,3}) (.*)$/.exec(block);
    if (heading) return `<h${heading[1].length}>${inline(heading[2])}</h${heading[1].length}>`;
    if (block.startsWith('|')) {
      return `<table><thead>${row(lines[0], 'th')}</thead><tbody>${lines.slice(2).map((l) => row(l, 'td')).join('')}</tbody></table>`;
    }
    if (/^- /.test(block)) return `<ul>${items(lines, /^- /)}</ul>`;
    if (/^\d+\. /.test(block)) return `<ol>${items(lines, /^\d+\. /)}</ol>`;
    return `<p>${inline(lines.join(' '))}</p>`;
  }).join('\n');
}
