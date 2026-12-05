import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

const envDir = '../..'; // single repo-root .env (see .env.example)

export default defineConfig(({ mode }) => {
  // Vite loads .env only after the config resolves, so read WEB_PORT explicitly.
  const env = loadEnv(mode, envDir, '');
  return {
    plugins: [react(), tailwindcss()],
    envDir,
    // Consume @orders/shared from source in dev, build and tests.
    resolve: { conditions: ['@orders/source'] },
    server: { port: Number(env.WEB_PORT || 5173), strictPort: true },
  };
});
