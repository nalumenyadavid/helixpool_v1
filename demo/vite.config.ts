import fs from 'node:fs';
import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const root = import.meta.dirname;

/** Starting values that differ in the demo. The build stops if the app's code no longer matches. */
const START_VALUES: Record<string, [string, string]> = {
  'ReceiptForm.tsx': ['useState<File | null>(null)', "useState<File | null>(() => new File(['Sample receipt'], 'sample-receipt.pdf', { type: 'application/pdf' }))"],
};

const startValues: Plugin = {
  name: 'demo-start-values',
  enforce: 'pre',
  transform(code, id) {
    const change = START_VALUES[path.basename(id)];
    if (!change) return null;
    if (code.split(change[0]).length !== 2) throw new Error(`Demo start value no longer matches ${id}`);
    return code.replace(change[0], () => change[1]);
  },
};

/** One self-contained page. */
const singlePage: Plugin = {
  name: 'demo-single-page',
  closeBundle() {
    const out = path.join(root, 'out');
    let html = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
    const read = (href: string) => fs.readFileSync(path.join(out, href), 'utf8');
    let script = '';
    html = html
      .replace(/<script type="module"[^>]*src="([^"]+)"[^>]*><\/script>/, (_, src: string) => {
        script = read(src).replaceAll('</script', '<\\/script');
        return '';
      })
      .replace(/<link rel="stylesheet"[^>]*href="(\.[^"]+)"[^>]*>/, (_, href: string) => `<style>${read(href)}</style>`)
      .replace('</body>', () => `<script type="module">${script}</script></body>`)
      .replace('<!doctype html>', '<!DOCTYPE html>');
    fs.writeFileSync(path.join(out, 'helixpool-demo.html'), html);
  },
};

export default defineConfig({
  root,
  base: './',
  publicDir: false,
  plugins: [startValues, react(), tailwindcss(), singlePage],
  build: { outDir: 'out', emptyOutDir: false },
});
