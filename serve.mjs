import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';

const types = new Map([
  ['/index.html', 'text/html; charset=utf-8'],
  ['/styles.css', 'text/css; charset=utf-8'],
  ['/app.js', 'text/javascript; charset=utf-8'],
  ['/split.mjs', 'text/javascript; charset=utf-8']
]);
const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 8080);
createServer(async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, {Allow: 'GET, HEAD'}).end();
    return;
  }
  let path = (req.url || '').split('?')[0];
  if (path === '/healthz') {
    res.writeHead(200, {'Content-Type': 'text/plain'}).end('ok');
    return;
  }
  if (path === '/') path = '/index.html';
  if (!types.has(path)) {
    res.writeHead(404).end('Not found');
    return;
  }
  try {
    const file = await readFile(new URL('.' + path, import.meta.url));
    res.writeHead(200, {
      'Content-Type': types.get(path),
      'Content-Length': file.length,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-cache'
    }).end(req.method === 'HEAD' ? undefined : file);
  } catch {
    res.writeHead(500).end('Project file unavailable');
  }
}).listen(port, host, () => console.log(`Split Table: http://${host}:${port}`));
