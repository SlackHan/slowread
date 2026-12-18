import type { Plugin, ViteDevServer, PreviewServer } from 'vite';
import { ArticleStorage } from './storage.ts';
import { createApiHandler } from './apiHandler.ts';

function attachApiMiddleware(
  server: ViteDevServer | PreviewServer,
  storage: ArticleStorage,
): void {
  const apiHandler = createApiHandler(storage);

  void storage.init().catch((err) => {
    console.error('[viteApiPlugin] failed to initialize storage:', err);
  });

  server.middlewares.use((req, res, next) => {
    apiHandler(req, res)
      .then((handled) => {
        if (!handled) {
          next();
        }
      })
      .catch((err) => {
        next(err);
      });
  });
}

export function viteApiPlugin(): Plugin {
  const storage = new ArticleStorage();

  return {
    name: 'slow-reading-local-api',
    configureServer(server) {
      attachApiMiddleware(server, storage);
    },
    configurePreviewServer(server) {
      attachApiMiddleware(server, storage);
    },
  };
}
