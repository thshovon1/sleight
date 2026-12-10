// Local upload test site, reachable as http://localhost:PORT and http://127.0.0.1:PORT
// (two origins, for cross-origin frames). /gen/<name> serves a download called
// <name>: a fixture's bytes (?from=x.png) or made-up contents (?bytes=N).
import { buildSync } from 'esbuild';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { ROOT } from './harness.ts';

const SITE = path.join(ROOT, 'test/site');
const FIXTURES = path.join(ROOT, 'test/fixtures');
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.pdf': 'application/pdf',
};

let reactBundle: string | null = null;
function react(): string {
  if (!reactBundle) {
    const out = buildSync({
      entryPoints: [path.join(SITE, 'react-app.tsx')], bundle: true, write: false, format: 'iife',
      jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' }, minify: true, logLevel: 'error',
    });
    reactBundle = out.outputFiles[0]!.text;
  }
  return reactBundle;
}

export interface Site {
  port: number; origin: string; otherOrigin: string; url(p: string): string; close(): Promise<void>;
  /** Serve these bytes at /gen/<name> (for files a test makes, such as large photos). */
  put(name: string, body: Buffer): void;
}

export async function startSite(): Promise<Site> {
  const made = new Map<string, Buffer>();
  const server = http.createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://x');
    let file: string;
    if (u.pathname === '/react-app.js') {
      res.writeHead(200, { 'content-type': 'text/javascript' });
      res.end(react());
      return;
    }
    if (u.pathname.startsWith('/gen/')) {
      // A download named <name>: a fixture's bytes (?from=), or made-up bytes (?bytes=).
      const name = decodeURIComponent(u.pathname.slice('/gen/'.length));
      const from = u.searchParams.get('from');
      let body: Buffer;
      const stored = made.get(name);
      if (stored) {
        body = stored;
      } else if (from) {
        body = fs.readFileSync(path.join(FIXTURES, path.basename(from)));
      } else {
        const bytes = Number(u.searchParams.get('bytes') ?? 64);
        body = Buffer.alloc(bytes);
        for (let i = 0; i < bytes; i++) body[i] = (name.charCodeAt(i % name.length) + i) & 255;
      }
      res.writeHead(200, {
        'content-type': 'application/octet-stream', 'cache-control': 'no-store',
        'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
      });
      res.end(body);
      return;
    }
    if (u.pathname.startsWith('/fixtures/')) file = path.join(FIXTURES, decodeURIComponent(u.pathname.slice('/fixtures/'.length)));
    else file = path.join(SITE, u.pathname === '/' ? 'index.html' : decodeURIComponent(u.pathname.slice(1)));
    if (!file.startsWith(SITE) && !file.startsWith(FIXTURES)) { res.writeHead(403); res.end(); return; }
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
    const headers: Record<string, string> = { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' };
    if (u.pathname === '/policy.html') headers['permissions-policy'] = 'clipboard-read=()';
    if (u.pathname === '/csp.html') headers['content-security-policy'] = "default-src 'self'; frame-src 'none'; child-src 'none'; img-src 'self'; style-src 'self'; script-src 'self'";
    res.writeHead(200, headers);
    res.end(fs.readFileSync(file));
  });
  await new Promise<void>((r) => server.listen(0, r));
  const port = (server.address() as { port: number }).port;
  return {
    port,
    origin: `http://localhost:${port}`,
    otherOrigin: `http://127.0.0.1:${port}`,
    url: (p: string) => `http://localhost:${port}${p}`,
    close: () => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); }),
    put: (name: string, body: Buffer) => { made.set(name, body); },
  };
}
