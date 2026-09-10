import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { fetchTiktokAvatar } from "./src/server/fetchTiktokAvatar.js";
import { searchItunes } from "./src/server/searchItunes.js";
import { isStorefrontCode } from "./src/shared/storefronts.js";

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    tailwindcss(),
    react(),
    // Dev-server middleware for /api/tiktok-avatar — mirrors the Vercel production handler
    // so `npm run dev` works identically to the deployed build with no extra tooling.
    {
      name: 'api-tiktok-avatar-dev-middleware',
      configureServer(server) {
        server.middlewares.use('/api/tiktok-avatar', async (req, res) => {
          const url = new URL(req.url || '', 'http://localhost');
          const handle = url.searchParams.get('handle') || '';
          const result = await fetchTiktokAvatar(handle);
          res.setHeader('Content-Type', 'application/json');
          if ('error' in result) {
            res.statusCode = result.status;
            res.end(JSON.stringify({ error: result.error }));
          } else {
            res.statusCode = 200;
            res.end(JSON.stringify(result));
          }
        });
      },
    },
    // Dev-server middleware for /api/search — mirrors the Vercel production handler
    // (media=music, entity=song, kind==='song' filtering) so `npm run dev` works
    // identically to the deployed build.
    {
      name: 'api-search-dev-middleware',
      configureServer(server) {
        server.middlewares.use('/api/search', async (req, res) => {
          const url = new URL(req.url || '', 'http://localhost');
          const term = url.searchParams.get('term') || '';
          const store = url.searchParams.get('store');
          const altStorefront = isStorefrontCode(store) ? store : 'gb';
          res.setHeader('Content-Type', 'application/json');
          const result = await searchItunes(term, altStorefront);
          if ('error' in result) {
            res.statusCode = result.status;
            res.end(JSON.stringify({ resultCount: 0, results: [] }));
          } else {
            res.statusCode = 200;
            res.end(JSON.stringify(result));
          }
        });
      },
    },
  ],
  server: {
    port: 5174,
    host: true,
    allowedHosts: true,
    headers: {
      "bypass-tunnel-reminder": "true",
    },
  },
});

