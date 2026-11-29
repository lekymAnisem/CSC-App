import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';

const workspace = fileURLToPath(new URL('../', import.meta.url));

export default defineConfig(({ mode }) => {
  const { API_PROXY, EXAMDESK_PORT } = loadEnv(mode, workspace, [
    'API_PROXY',
    'EXAMDESK_PORT',
  ]);
  const composeWeb = `http://127.0.0.1:${EXAMDESK_PORT || '8080'}`;
  const target = API_PROXY || `http://127.0.0.1:${EXAMDESK_PORT || '3000'}`;

  return {
    plugins: [react(), tailwind()],
    server: {
      proxy: {
        '^/api(?:/|$)': target,
        '^/examdesk-quarantine/incoming/[0-9a-f-]+(?:\\?|$)': {
          target: composeWeb,
          changeOrigin: false,
        },
      },
    },
  };
});
