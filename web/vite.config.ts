import fs from 'fs';
import path from 'path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// BEFE-06: Otomatis stamp versi CACHE_NAME unik di dist/sw.js pada setiap build rilis
function stampServiceWorkerVersion(): Plugin {
  return {
    name: 'minesafedrive-sw-version',
    apply: 'build',
    closeBundle() {
      const distSwPath = path.resolve(__dirname, 'dist', 'sw.js');
      if (!fs.existsSync(distSwPath)) return;
      const pkgPath = path.resolve(__dirname, '..', 'package.json');
      let pkgVersion = '1.0.0';
      try {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
        if (pkg?.version) pkgVersion = String(pkg.version);
      } catch {}
      const stamp = `v${pkgVersion}-${Date.now().toString(36)}`;
      const content = fs.readFileSync(distSwPath, 'utf8');
      const updated = content.replace(/__MSD_SW_VERSION__/g, stamp);
      if (updated !== content) {
        fs.writeFileSync(distSwPath, updated, 'utf8');
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), stampServiceWorkerVersion()],
  server: {
    port: 5174,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:4000',
        changeOrigin: true,
        ws: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          charts: ['recharts'],
          map: ['leaflet'],
        },
      },
    },
  },
});
