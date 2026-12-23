// A small site with known behaviour: a slow image, a blocking script, an error, a
// client-side route and a cross-origin iframe.
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { crc32, deflateSync } from 'node:zlib';

// Chrome leaves near-empty images out of LCP (under 0.05 bits per displayed pixel), so
// this one is noise and does not compress away. It also counts an image at no more than
// its natural size, so it has to be bigger than the heading.
function noisePng(width, height) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const size = Buffer.alloc(4); size.writeUInt32BE(data.length);
    const sum = Buffer.alloc(4); sum.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header.set([8, 2], 8);
  const rows = Array.from({ length: height }, () => Buffer.concat([Buffer.from([0]), randomBytes(width * 3)]));
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0)),
  ]);
}
const PNG = noisePng(300, 200);

const home = (port) => `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width"><title>Shop home</title>
<link rel="stylesheet" href="/main.css"><script src="/block.js"></script></head>
<body><h1>Shop</h1><img id="hero" src="/hero.png" width="600" height="400" alt="Hero">
<button id="go">Open product</button><button id="slow">Slow handler</button><div id="view"></div>
<iframe src="http://127.0.0.1:${port}/frame" width="300" height="100" title="Pay"></iframe>
<script>
  function unusedCode() { ${'console.log("never"); '.repeat(60)} }
  document.getElementById('slow').onclick = () => { const t = performance.now(); while (performance.now() - t < 120); };
  document.getElementById('go').onclick = async () => {
    const text = await (await fetch('/product.json')).text();
    document.getElementById('view').innerHTML = '<h2 style="font-size:60px">' + JSON.parse(text).name + '</h2>';
    history.pushState({}, '', '/product/1'); document.title = 'Product 1';
  };
  setTimeout(() => { throw new Error('checkout is not defined'); }, 50);
</script></body></html>`;

// A page that keeps itself available offline but not the data it shows.
const APP = `<!doctype html><html lang="en"><title>Offline app</title><h1>Notes</h1><script>
  navigator.serviceWorker.register('/app/sw.js'); fetch('/app/live.json').catch(() => {});
</script></html>`;
const APP_WORKER = `
  addEventListener('install', (e) => { skipWaiting(); e.waitUntil(caches.open('v1').then((c) => c.add('/app/'))); });
  addEventListener('activate', (e) => e.waitUntil(clients.claim()));
  addEventListener('fetch', (e) => e.respondWith(e.request.mode === 'navigate' ? caches.match('/app/') : fetch(e.request)));`;

export async function startSite() {
  const server = createServer((req, res) => {
    const { pathname: path, searchParams } = new URL(req.url, 'http://x');
    const send = (type, body, delay = 0, headers = {}) => setTimeout(() => {
      res.writeHead(200, { 'content-type': type, 'cache-control': 'max-age=600', ...headers });
      res.end(body);
    }, delay);
    const { port } = server.address();
    if (path === '/main.css') return send('text/css', 'body{font-family:sans-serif}.never{color:red}', 40);
    if (path === '/block.js') return send('text/javascript', 'const e=performance.now()+130;while(performance.now()<e);');
    if (path === '/hero.png') return send('image/png', PNG, 300);
    if (path === '/product.json') return send('application/json', '{"name":"Blue kettle"}', 80);
    if (path === '/frame') return send('text/html', '<h1>Payment form</h1>', 60);
    if (path === '/app/') return send('text/html', APP);
    if (path === '/app/sw.js') return send('text/javascript', APP_WORKER);
    if (path === '/app/live.json') return send('application/json', '{}', 0, { 'cache-control': 'no-store' });
    if (path === '/missing') { res.writeHead(404, { 'content-type': 'text/html' }); return res.end('<h1>Gone</h1>'); }
    if (path === '/favicon.ico') return send('image/png', PNG);
    return send('text/html', home(port), Number(searchParams.get('delay') ?? 30), { 'cache-control': 'no-cache' });
  });
  await new Promise((done) => server.listen(0, done));
  return { url: `http://localhost:${server.address().port}/`, close: () => server.close() };
}
