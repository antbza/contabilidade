import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig, type Plugin} from 'vite';

// OCR servido pelo próprio site (sem CDN): worker, núcleo wasm e idioma português em /ocr/.
function ocrAssets(): Plugin {
  const modules = path.resolve(__dirname, 'node_modules');
  const core = path.join(modules, 'tesseract.js-core');
  const files = new Map<string, string>([
    ['worker.min.js', path.join(modules, 'tesseract.js/dist/worker.min.js')],
    ['por.traineddata.gz', path.join(modules, '@tesseract.js-data/por/4.0.0_best_int/por.traineddata.gz')],
    ...fs
      .readdirSync(core)
      .filter((name) => name.endsWith('-lstm.wasm.js'))
      .map((name): [string, string] => [name, path.join(core, name)]),
  ]);
  return {
    name: 'ocr-assets',
    configureServer(server) {
      server.middlewares.use('/ocr', (req, res, next) => {
        const name = (req.url ?? '').split('?')[0].slice(1);
        const file = files.get(name);
        if (!file) return next();
        res.setHeader(
          'Content-Type',
          name.endsWith('.js') ? 'text/javascript' : 'application/gzip'
        );
        fs.createReadStream(file).pipe(res);
      });
    },
    generateBundle() {
      for (const [name, file] of files) {
        this.emitFile({type: 'asset', fileName: `ocr/${name}`, source: fs.readFileSync(file)});
      }
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      ocrAssets(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
