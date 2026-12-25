import { defineConfig } from 'vite'
import fs from 'node:fs'
import path from 'node:path'

const here = import.meta.dirname
// PDF.js подгружает шрифты и декодеры отдельными файлами — кладём их рядом с приложением.
const pdfAssets = {
    name: 'pdf-assets',
    buildStart() {
        for (const d of ['cmaps', 'standard_fonts', 'wasm'])
            fs.cpSync(path.join(here, 'node_modules/pdfjs-dist', d), path.join(here, 'web/public/pdfjs', d), { recursive: true })
    },
}

export default defineConfig({
    root: 'web',
    plugins: [pdfAssets],
    oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
    build: { outDir: '../dist', emptyOutDir: true, target: 'es2022', assetsInlineLimit: 0, chunkSizeWarningLimit: 1500 },
    server: { proxy: { '/api': 'http://localhost:3000' } },
})
