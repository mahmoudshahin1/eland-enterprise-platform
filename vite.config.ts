import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';
import {isNestRoute} from './scripts/parity/nestRoutes.mjs';

export default defineConfig(({command, mode}) => {
  const env = loadEnv(mode, process.cwd(), '');
  if (command === 'build' && process.env.VITE_USER_NODE_ENV && process.env.VITE_USER_NODE_ENV !== 'production') {
    throw new Error('Remove NODE_ENV from .env. Build the demo with `npm run build`.');
  }
  const NEST_URL = env.BACKEND_URL || 'http://127.0.0.1:3000';
  const LEGACY_URL = env.LEGACY_URL || 'http://127.0.0.1:3847';
  // VIP journey UI must keep login and inquiry APIs on the same legacy server.
  const VIP_FLOW_LEGACY =
    env.VIP_FLOW_LEGACY === '1' || process.env.npm_lifecycle_event === 'dev:vip-ui';
  const disableHmr = env.DISABLE_HMR === 'true';

  return {
    plugins: [react(), tailwindcss()],
    build: {
      rollupOptions: {
        output: {
          // Stable vendor chunks so a screen change does not invalidate the framework or heavy libraries.
          manualChunks(id: string) {
            if (!id.includes('node_modules')) return undefined;
            if (/node_modules[\/](react|react-dom|react-router|react-router-dom|scheduler)[\/]/.test(id)) return 'react';
            if (/node_modules[\/](recharts|d3-[^\/]+|victory-vendor)[\/]/.test(id)) return 'charts';
            if (/node_modules[\/]xlsx[\/]/.test(id)) return 'xlsx';
            if (/node_modules[\/](three|@react-three)[\/]/.test(id)) return 'three';
            return undefined;
          },
        },
      },
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // Allow Cursor Cloud / preview Host headers. Vite 6 blocks unknown hosts.
      allowedHosts: true as const,
      host: true,
      port: 5173,
      hmr: !disableHmr,
      watch: disableHmr ? null : {},
      proxy: {
        // Method + path routing: only routes listed in scripts/parity/nestRoutes.mjs go to Nest.
        '/api': {
          target: LEGACY_URL,
          changeOrigin: true,
          secure: false,
          configure: (proxy) => {
            const web = proxy.web.bind(proxy);
            proxy.web = (req, res, options, callback) => {
              const routed = {
                ...options,
                target: !VIP_FLOW_LEGACY && isNestRoute(req.method, req.url) ? NEST_URL : LEGACY_URL,
              };
              return callback ? web(req, res, routed, callback) : web(req, res, routed);
            };
          },
        },
      },
    },
  };
});
