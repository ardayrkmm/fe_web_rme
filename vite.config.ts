import { defineConfig, type Plugin } from 'vite'
import react, { reactCompilerPreset } from '@vitejs/plugin-react'
import babel from '@rolldown/plugin-babel'
import fs from 'node:fs'
import path from 'node:path'

function offlineAssetsManifestPlugin(): Plugin {
  return {
    name: 'offline-assets-manifest',
    apply: 'build',
    closeBundle() {
      const distDir = path.resolve(import.meta.dirname, 'dist');
      const assetsDir = path.join(distDir, 'assets');
      const urls: string[] = ['/index.html', '/manifest.webmanifest'];
      if (fs.existsSync(assetsDir)) {
        for (const file of fs.readdirSync(assetsDir)) {
          urls.push(`/assets/${file}`);
        }
      }
      fs.writeFileSync(path.join(distDir, 'sw-assets.json'), JSON.stringify(urls, null, 2));
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    babel({ presets: [reactCompilerPreset()] }),
    offlineAssetsManifestPlugin(),
  ],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
})
