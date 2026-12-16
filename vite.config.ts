import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { defineConfig } from 'vite';

function buildAutoVersion(): { version: string; builtAt: string } {
  const now = new Date();
  const tashkent = new Date(now.getTime() + 5 * 60 * 60 * 1000);
  const yyyy = tashkent.getUTCFullYear();
  const yy = String(yyyy).slice(-2);
  const mm = String(tashkent.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(tashkent.getUTCDate()).padStart(2, '0');
  const hh = String(tashkent.getUTCHours()).padStart(2, '0');
  const min = String(tashkent.getUTCMinutes()).padStart(2, '0');
  const shortSha = (process.env.VERCEL_GIT_COMMIT_SHA || '').trim().slice(0, 6);
  const version = shortSha
    ? `v${yy}.${mm}.${dd}.${hh}${min}-${shortSha}`
    : `v${yy}.${mm}.${dd}.${hh}${min}`;
  const builtAt = `${dd}.${mm}.${yyyy} ${hh}:${min}`;
  return { version, builtAt };
}

export default defineConfig(() => {
  const appVersionInfo = buildAutoVersion();
  return {
    plugins: [react(), tailwindcss()],
    define: {
      __APP_VERSION__: JSON.stringify(appVersionInfo.version),
      __APP_BUILT_AT__: JSON.stringify(appVersionInfo.builtAt),
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      hmr: false,
      watch: null,
    },
    build: {
      target: 'es2020',
      cssCodeSplit: true,
      chunkSizeWarningLimit: 1200,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules')) {
              if (id.includes('react') || id.includes('react-dom')) {
                return 'vendor-react';
              }
              if (id.includes('lucide-react')) {
                return 'vendor-icons';
              }
              if (id.includes('firebase')) {
                return 'vendor-firebase';
              }
              if (id.includes('jspdf') || id.includes('html2canvas') || id.includes('qrcode')) {
                return 'vendor-pdf';
              }
              if (id.includes('xlsx')) {
                return 'vendor-xlsx';
              }
            }
            if (id.includes('realFirestoreSnapshot.json')) {
              return 'seed-database-data';
            }
          },
        },
      },
    },
  };
});
