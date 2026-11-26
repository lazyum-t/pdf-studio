import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    target: 'es2022',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          'pdf-lib': ['pdf-lib', '@pdf-lib/fontkit'],
          'pdfjs': ['pdfjs-dist'],
          'export-tools': ['jszip', 'jspdf', 'html2canvas'],
        },
      },
    },
  },
  optimizeDeps: {
    include: ['pdf-lib', '@pdf-lib/fontkit', 'sortablejs', 'jszip', 'jspdf', 'html2canvas', 'lucide'],
  },
});
