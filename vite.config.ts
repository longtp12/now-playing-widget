import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";

// https://vite.dev/config/
export default defineConfig({
  plugins: [tailwindcss(), react()],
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
