import { defineConfig } from 'wxt';

export default defineConfig({
  srcDir: 'src',
  entrypointsDir: '.',
  // Explicit imports keep typecheck independent of the generated .wxt/ folder.
  imports: false,
});
