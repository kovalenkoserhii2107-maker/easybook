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

// Страница книги трогается сразу и мягко замирает, а не едет ровно.
const softTurn = {
    name: 'foliate-turn',
    transform(code, id) {
        if (!id.includes('foliate-js/paginator.js')) return
        const from = 'const easeOutQuad = x => 1 - (1 - x) * (1 - x)'
        if (!code.includes(from)) throw new Error('foliate-js изменился: проверьте softTurn в vite.config.js')
        return { code: code.replace(from, 'const easeOutQuad = x => x >= 1 ? 1 : 1 - Math.exp(-8 * x) * (1 + 8 * x)'), map: null }
    },
}

// foliate-js откликается на размер и прокрутку, даже когда глава ещё не загрузилась, и падает на пустом документе.
const guardRender = {
    name: 'foliate-guard',
    transform(code, id) {
        if (!id.includes('foliate-js/paginator.js')) return
        for (const [from, to] of [
            ['if (!layout || !this.document) return', 'if (!layout || !this.document?.body) return'],
            ['requestAnimationFrame(() => {\n            this.#replaceBackground(', 'requestAnimationFrame(() => {\n            if (this.#view) this.#replaceBackground('],
            ['#afterScroll(reason) {', '#afterScroll(reason) {\n        if (!this.#view?.document?.body) return'],
        ]) {
            if (!code.includes(from)) throw new Error('foliate-js изменился: проверьте guardRender в vite.config.js')
            code = code.replace(from, to)
        }
        return { code, map: null }
    },
}

export default defineConfig({
    root: 'web',
    plugins: [pdfAssets, guardRender, softTurn],
    oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
    build: { outDir: '../dist', emptyOutDir: true, target: 'es2022', assetsInlineLimit: 0, chunkSizeWarningLimit: 1500 },
    server: { proxy: { '/api': 'http://localhost:3000' } },
})
