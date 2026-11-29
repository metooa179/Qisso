import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const apiProxy = {
  '/api': {
    target: process.env.VITE_API_PROXY ?? 'http://localhost:4000',
    changeOrigin: true,
    rewrite: (path: string) => path.replace(/^\/api/, ''),
  },
};

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    host: true,
    // Preview hosts in this environment are proxied through a shared domain.
    allowedHosts: ['.prod-runtime.all-hands.dev'],
    // Vite answers every OPTIONS itself when CORS is on, which swallows the API's
    // preflight; the app is same-origin here, so let the proxy own that traffic.
    cors: false,
    proxy: apiProxy,
  },
  preview: {
    allowedHosts: ['.prod-runtime.all-hands.dev'],
    cors: false,
    proxy: apiProxy,
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
  },
});
