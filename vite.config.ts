import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { pwaOptions } from './src/pwa/config.ts';

/**
 * Serves the Vercel functions in api/ from the dev server, so search behaves
 * the same locally (server-only keys come from .env.local, never the bundle).
 */
function apiDevServer(): Plugin {
  return {
    name: 'starfall-api-dev',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const m = /^\/api\/([a-z]+)(?:\?|$)/.exec(req.url ?? '');
        if (!m) return next();
        try {
          const mod = (await server.ssrLoadModule(`/api/${m[1]}.ts`)) as {
            GET?: (r: Request) => Promise<Response>;
          };
          if (!mod.GET) return next();
          const headers = new Headers();
          for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
          const response = await mod.GET(new Request(`http://localhost${req.url}`, { headers }));
          res.statusCode = response.status;
          response.headers.forEach((v, k) => res.setHeader(k, v));
          res.end(Buffer.from(await response.arrayBuffer()));
        } catch (e) {
          next(e);
        }
      });
    },
  };
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // Make server-side keys (e.g. GOOGLE_PLACES_API_KEY) visible to the dev API functions.
  for (const [k, v] of Object.entries(loadEnv(mode, process.cwd(), ''))) process.env[k] ??= v;
  return {
    plugins: [react(), apiDevServer(), VitePWA(pwaOptions)],
    build: {
      target: 'es2022',
      sourcemap: true,
      chunkSizeWarningLimit: 2000,
    },
    worker: {
      format: 'es' as const,
    },
    test: {
      environment: 'node',
      include: ['src/**/*.test.ts', 'src/**/*.test.tsx', 'tests/**/*.test.ts', 'scripts/**/*.test.mjs'],
    },
  };
});
