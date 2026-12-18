import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { ArticleStorage } from './storage.ts';
import { createApiHandler } from './apiHandler.ts';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.markdown': 'text/markdown; charset=utf-8',
};

const DIST_DIR = resolve(process.cwd(), 'dist');

async function serveStaticFile(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const method = (req.method ?? 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    res.statusCode = 405;
    res.end('Method Not Allowed');
    return;
  }

  let pathname: string;
  try {
    const url = new URL(req.url ?? '/', 'http://localhost');
    pathname = decodeURIComponent(url.pathname);
  } catch {
    res.statusCode = 400;
    res.end('Bad Request');
    return;
  }

  if (pathname.includes('\0')) {
    res.statusCode = 400;
    res.end('Bad Request');
    return;
  }

  const requestedPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  let filePath = resolve(DIST_DIR, requestedPath);

  // Prevent path traversal outside dist/
  const rel = relative(DIST_DIR, filePath);
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    res.statusCode = 403;
    res.end('Forbidden');
    return;
  }

  let fileExists = false;
  try {
    const info = await stat(filePath);
    fileExists = info.isFile();
  } catch {
    fileExists = false;
  }

  // SPA fallback to index.html for client-side routes without file extension
  if (!fileExists) {
    if (extname(requestedPath)) {
      res.statusCode = 404;
      res.end('Not Found');
      return;
    }
    filePath = join(DIST_DIR, 'index.html');
  }

  try {
    const content = await readFile(filePath);
    const ext = extname(filePath).toLowerCase();
    res.statusCode = 200;
    res.setHeader('Content-Type', MIME_TYPES[ext] ?? 'application/octet-stream');
    res.setHeader('Content-Length', content.length);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const assetsPrefix = `${resolve(DIST_DIR, 'assets')}${sep}`;
    if (filePath.startsWith(assetsPrefix)) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    } else {
      res.setHeader('Cache-Control', 'no-cache');
    }
    if (method === 'HEAD') {
      res.end();
    } else {
      res.end(content);
    }
  } catch {
    res.statusCode = 404;
    res.end('Not Found (run "npm run build" first)');
  }
}

async function main(): Promise<void> {
  const storage = new ArticleStorage();
  await storage.init();

  const apiHandler = createApiHandler(storage);
  const host = process.env.HOST ?? '127.0.0.1';
  const port = Number(process.env.PORT ?? '5173');
  const autoExit = process.env.SLOW_READING_AUTO_EXIT === '1';

  const activeClients = new Set<ServerResponse>();
  let shutdownTimer: NodeJS.Timeout | null = null;
  let server: ReturnType<typeof createServer>;

  const cancelShutdown = () => {
    if (shutdownTimer) {
      clearTimeout(shutdownTimer);
      shutdownTimer = null;
    }
  };

  const scheduleShutdown = (delayMs: number) => {
    if (!autoExit) return;
    cancelShutdown();
    shutdownTimer = setTimeout(() => {
      if (activeClients.size > 0) return;
      server.close(() => {
        process.exit(0);
      });
      // Safety net in case keep-alive sockets linger
      setTimeout(() => process.exit(0), 1500).unref();
    }, delayMs);
  };

  server = createServer((req, res) => {
    const pathname = (req.url ?? '/').split('?')[0];

    if (pathname === '/api/session' && (req.method ?? 'GET').toUpperCase() === 'GET') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'X-Content-Type-Options': 'nosniff',
        Connection: 'keep-alive',
      });
      res.write(': connected\n\n');

      activeClients.add(res);
      cancelShutdown();

      const keepAlive = setInterval(() => {
        if (!res.writableEnded && !res.destroyed) {
          res.write(': ping\n\n');
        }
      }, 25000);
      keepAlive.unref();

      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        clearInterval(keepAlive);
        activeClients.delete(res);
        if (activeClients.size === 0) {
          scheduleShutdown(8000);
        }
      };

      req.on('close', cleanup);
      res.on('close', cleanup);
      return;
    }

    void (async () => {
      const handled = await apiHandler(req, res);
      if (!handled) {
        await serveStaticFile(req, res);
      }
    })().catch((err) => {
      console.error('[prodServer] request error:', err);
      if (!res.headersSent) {
        res.statusCode = 500;
        res.end('Internal Server Error');
      }
    });
  });

  server.listen(port, host, () => {
    console.log(`Slow Reading server running at http://${host}:${port}`);
    if (autoExit) {
      // If no browser connects within 30s of launch, exit cleanly
      scheduleShutdown(30000);
    }
  });
}

void main();
