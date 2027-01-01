import { defineConfig } from 'vite';

export default defineConfig({
    // Relative, so that the build runs from any folder of a web server.
    base: './',
    build: { chunkSizeWarningLimit: 2000 },
});
