// Minimal static server for the demo shop. Serves web/ and the shared src/ modules.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const port = Number(process.env.PORT || 4173);
const host = process.env.HOST || '127.0.0.1';

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://local');
  let rel = url.pathname === '/' ? '/web/index.html' : url.pathname;
  if (!rel.startsWith('/src/')) rel = '/web' + rel.replace(/^\/web/, '');
  const file = normalize(join(root, rel));
  if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': types[extname(file)] || 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
  }
}).listen(port, host, () => console.log(`demo shop on http://${host}:${port}`));
