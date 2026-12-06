import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';

// Self-signed HTTPS so Meta Quest 3 can open https://<lan-ip>:5173 —
// WebXR (immersive-ar, hand tracking) requires a secure context.
export default defineConfig(({ command }) => ({
  plugins: command === 'serve' ? [basicSsl()] : [],
  server: {
    host: true,
    port: 5173,
    strictPort: true,
  },
  build: {
    target: 'esnext',
  },
}));
