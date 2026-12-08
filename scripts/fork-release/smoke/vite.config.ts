import solid from '@solidjs/vite-plugin';
import { defineConfig } from 'vite';

// SSR start mode: the build writes dist/server/node.js, whose listener serves the page and the client assets.
export default defineConfig({
  plugins: [solid({ ssr: true, start: { nodeServer: true } })],
});
