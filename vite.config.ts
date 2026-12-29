import { defineConfig, loadEnv } from 'vite';
import { aiPlugin } from './server/ai.ts';

export default defineConfig(({ mode }) => {
  // Server side only. Nothing here reaches the browser bundle.
  for (const [k, v] of Object.entries(loadEnv(mode, process.cwd(), 'ANTHROPIC_'))) if (v) process.env[k] ??= v;
  return { plugins: [aiPlugin()], worker: { format: 'es' }, optimizeDeps: { exclude: ['manifold-3d'] }, build: { target: 'es2022', rolldownOptions: { input: ['index.html', 'play/index.html', 'admin/index.html', 'order/index.html'] }, chunkSizeWarningLimit: 900 } };
});
