import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { fetchTiktokAvatar } from "./src/server/fetchTiktokAvatar.js";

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
  ],
  server: {
    port: 5174,
    host: true,
    allowedHosts: true,
    headers: {
      "bypass-tunnel-reminder": "true",
    },
    proxy: {
      // In dev, forward /api/search?term=X to itunes.apple.com/search?term=X
      '/api/search': {
        target: 'https://itunes.apple.com',
        changeOrigin: true,
        rewrite: (path) => path.replace('/api/search', '/search'),
      },
    },
  },
});

