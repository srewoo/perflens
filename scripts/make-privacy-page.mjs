// Writes public/privacy.html from PRIVACY.md, so the policy in the extension and the one
// in the repository cannot say different things. Styled like the scoring page.
import { readFileSync, writeFileSync } from 'node:fs';
import { toHtml } from './lib/markdown.mjs';

const at = (path) => new URL(`../${path}`, import.meta.url);
const [style] = /<style>[\s\S]*?<\/style>/.exec(readFileSync(at('public/how-scoring.html'), 'utf8'));

writeFileSync(at('public/privacy.html'), `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>PerfLens privacy policy</title>
    ${style}
  </head>
  <body><main>
${toHtml(readFileSync(at('PRIVACY.md'), 'utf8'))}
  </main></body>
</html>
`);
console.log('public/privacy.html');
