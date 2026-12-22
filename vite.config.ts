import { defineConfig } from 'vite'
import { fileURLToPath, URL } from 'node:url'
import pyodideAssets from 'crypto-lab-hidden-bit/vite-pyodide';
import pythonKit from 'crypto-lab-hidden-bit/vite-python-kit';

export default defineConfig({
  worker: { format: 'es' as const },
  plugins: [
    pyodideAssets(),
    pythonKit({ directory: 'python', fileName: 'order-leak-python-kit.zip', prefix: 'order-leak-python-kit' }),
  ],
  base: '/crypto-lab-order-leak/',
  build: { target: 'es2022' },
  test: {
    include: ['src/**/*.test.ts'],
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
})