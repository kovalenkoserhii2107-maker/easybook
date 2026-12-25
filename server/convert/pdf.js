import path from 'node:path'
import { createRequire } from 'node:module'
import { createCanvas, ImageData } from '@napi-rs/canvas'
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import { escapeXml, looksLikeHeading, guessLanguage } from './text.js'
import { buildEpub, ImageStore } from './epub-build.js'
import { UserError } from './zip.js'

const { OPS, Util } = pdfjs
const pkg = path.dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'))
const dir = d => path.join(pkg, d) + '/'

async function open(data) {
    try {
        return await pdfjs.getDocument({
            data: new Uint8Array(data), verbosity: 0, fontExtraProperties: true, isEvalSupported: false,
            isOffscreenCanvasSupported: false, isImageDecoderSupported: false,
            cMapUrl: dir('cmaps'), cMapPacked: true, standardFontDataUrl: dir('standard_fonts'), wasmUrl: dir('wasm'),
        }).promise
    } catch (e) {
        if (e?.name === 'PasswordException') throw new UserError('PDF закрыт паролем. Снимите пароль и загрузите файл ещё раз.')
        throw new UserError('PDF повреждён, его не удалось прочитать.')
    }
}

export async function firstPage(buf) {
    const doc = await open(buf)
    try { return await renderPage(doc, 1, 700) } finally { await doc.loadingTask.destroy() }
}

async function renderPage(doc, number, width) {
    const page = await doc.getPage(number)
    const base = page.getViewport({ scale: 1 })
    const viewport = page.getViewport({ scale: Math.min(4, width / base.width) })
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height))
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    await page.render({ canvas: null, canvasContext: ctx, viewport }).promise
    return canvas.toBuffer('image/jpeg', 86)
}

function encodeImage(img) {
    const { width, height, kind, data } = img
    if (!data || !width || !height || width * height > 60e6) return null
    const rgba = new Uint8ClampedArray(width * height * 4)
    let alpha = false
    if (kind === 1) {
        const stride = (width + 7) >> 3
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
            const v = data[y * stride + (x >> 3)] & (128 >> (x & 7)) ? 255 : 0
            const o = (y * width + x) * 4
            rgba[o] = rgba[o + 1] = rgba[o + 2] = v; rgba[o + 3] = 255
        }
    } else if (kind === 2) {
        for (let i = 0, o = 0; o < rgba.length; i += 3, o += 4) {
            rgba[o] = data[i]; rgba[o + 1] = data[i + 1]; rgba[o + 2] = data[i + 2]; rgba[o + 3] = 255
        }
    } else {
        rgba.set(data.subarray(0, rgba.length))
        for (let o = 3; o < rgba.length; o += 4) if (rgba[o] < 250) { alpha = true; break }
    }
    const full = createCanvas(width, height)
    full.getContext('2d').putImageData(new ImageData(rgba, width, height), 0, 0)
    const k = Math.min(1, 1600 / Math.max(width, height))
    let canvas = full
    if (k < 1) {
        canvas = createCanvas(Math.round(width * k), Math.round(height * k))
        canvas.getContext('2d').drawImage(full, 0, 0, canvas.width, canvas.height)
    }
    // Рисунки с прозрачностью и мелкие схемы храним без потерь, фотографии — в jpeg.
    return alpha || width * height < 90_000 ? canvas.toBuffer('image/png') : canvas.toBuffer('image/jpeg', 85)
}

const getObj = (page, name) => new Promise(resolve => {
    const timer = setTimeout(() => resolve(null), 5000)
    const store = name.startsWith('g_') ? page.commonObjs : page.objs
    try { store.get(name, o => { clearTimeout(timer); resolve(o) }) } catch { clearTimeout(timer); resolve(null) }
})

/** Картинки страницы с координатами: идём по командам рисования и следим за матрицей. */
async function pageImages(page, ops, viewport) {
    const found = []
    let m = [1, 0, 0, 1, 0, 0]
    const stack = []
    for (let i = 0; i < ops.fnArray.length; i++) {
        const fn = ops.fnArray[i], args = ops.argsArray[i]
        if (fn === OPS.save) stack.push(m)
        else if (fn === OPS.restore) m = stack.pop() ?? m
        else if (fn === OPS.transform) m = Util.transform(m, args)
        else if (fn === OPS.paintFormXObjectBegin) { stack.push(m); if (args[0]) m = Util.transform(m, args[0]) }
        else if (fn === OPS.paintFormXObjectEnd) m = stack.pop() ?? m
        else if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject) {
            const t = Util.transform(viewport.transform, m)
            const xs = [t[4], t[4] + t[0], t[4] + t[2], t[4] + t[0] + t[2]]
            const ys = [t[5], t[5] + t[1], t[5] + t[3], t[5] + t[1] + t[3]]
            const box = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }
            if (box.w < 28 || box.h < 28 || Math.min(box.w, box.h) / Math.max(box.w, box.h) < 0.03) continue
            found.push({ ...box, ref: args[0] })
        }
    }
    return found
}

function pageLines(content, viewport, fonts) {
    const lines = []
    let line = null
    for (const it of content.items) {
        if (it.str === undefined) continue
        const t = Util.transform(viewport.transform, it.transform)
        const size = Math.hypot(t[2], t[3]) || Math.abs(it.height)
        // Повёрнутый текст — это поля и водяные знаки.
        if (it.str.trim() && Math.abs(t[1]) > Math.abs(t[0]) * 0.2) continue
        const x = t[4], y = t[5], w = it.width * (viewport.scale ?? 1)
        if (!it.str.trim()) { if (line && it.str) line.space = true; if (it.hasEOL) line = null; continue }
        const same = line && Math.abs(line.y - y) < Math.max(size, line.size) * 0.45 && x > line.right - size * 1.5 && x - line.right < size * 6
        if (!same) lines.push(line = { x, y, right: x, size, parts: [], space: false })
        const font = fonts.get(it.fontName) ?? {}
        const gap = x - line.right
        const prev = line.parts.at(-1)
        const needSpace = prev && !/\s$/.test(prev.text) && !/^\s/.test(it.str) && (line.space || gap > size * 0.16)
        const sup = size < line.size * 0.8 && y < line.y - line.size * 0.15
        line.parts.push({ text: (needSpace ? ' ' : '') + it.str, bold: font.bold, italic: font.italic, sup })
        line.right = Math.max(line.right, x + w)
        if (size > line.size && !sup) { line.size = size; line.y = y }
        line.space = false
        if (it.hasEOL) line = null
    }
    for (const l of lines) {
        l.text = l.parts.map(p => p.text).join('').replace(/\s+/g, ' ').trim()
        const chars = l.parts.reduce((n, p) => n + p.text.length, 0)
        l.bold = l.parts.reduce((n, p) => n + (p.bold ? p.text.length : 0), 0) > chars * 0.8
    }
    return lines.filter(l => l.text)
}

const median = a => a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : 0
const mode = (pairs, step) => {
    const m = new Map()
    for (const [v, w] of pairs) { const k = Math.round(v / step); m.set(k, (m.get(k) ?? 0) + w) }
    return ([...m].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0) * step
}

/** Колонтитулы и номера страниц: одинаковые строки у края на многих страницах. */
function dropRunningHeads(pages) {
    const key = s => s.toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').trim()
    const seen = new Map()
    const edges = p => {
        const sorted = [...p.lines].sort((a, b) => a.y - b.y)
        return [...sorted.slice(0, 2).filter(l => l.y < p.height * 0.14), ...sorted.slice(-2).filter(l => l.y > p.height * 0.86)]
    }
    for (const p of pages) for (const k of new Set(edges(p).map(l => key(l.text)))) seen.set(k, (seen.get(k) ?? 0) + 1)
    const limit = Math.max(3, pages.length * 0.04)
    for (const p of pages) {
        const drop = new Set(edges(p).filter(l => seen.get(key(l.text)) >= limit || /^[-–—\s]*(\d{1,4}|[ivxlc]{1,7})[-–—\s]*$/i.test(l.text)))
        p.lines = p.lines.filter(l => !drop.has(l))
    }
}

function lineHtml(l) {
    let out = ''
    for (const p of l.parts) {
        let s = escapeXml(p.text)
        if (!s) continue
        const body = s.trim()
        if (body) {
            let w = body
            if (p.sup) w = `<sup>${w}</sup>`
            if (p.italic) w = `<em>${w}</em>`
            if (p.bold && !l.heading) w = `<strong>${w}</strong>`
            s = s.replace(body, () => w)
        }
        out += s
    }
    return out.replace(/<\/(em|strong)>(\s*)<\1>/g, '$2').replace(/\s+/g, ' ').trim()
}

async function outlineChapters(doc) {
    const outline = await doc.getOutline().catch(() => null)
    if (!outline?.length) return []
    const out = []
    const walk = async (items, depth) => {
        for (const it of items) {
            try {
                const dest = typeof it.dest === 'string' ? await doc.getDestination(it.dest) : it.dest
                if (dest?.[0] != null) {
                    const page = typeof dest[0] === 'number' ? dest[0] : await doc.getPageIndex(dest[0])
                    out.push({ title: it.title.replace(/\s+/g, ' ').trim(), page, depth })
                }
            } catch { /* битая закладка */ }
            if (it.items?.length && depth < 1) await walk(it.items, depth + 1)
        }
    }
    await walk(outline, 0)
    return out.sort((a, b) => a.page - b.page)
}

/** Скан без текста видно по нескольким десяткам страниц. Тогда не распаковываем картинки: они съедают всю память. */
async function looksScanned(doc) {
    const step = Math.max(1, Math.floor(doc.numPages / 40))
    let blank = 0, seen = 0, chars = 0
    for (let n = 1; n <= doc.numPages; n += step) {
        const page = await doc.getPage(n)
        const size = (await page.getTextContent()).items.reduce((s, i) => s + (i.str?.trim().length ?? 0), 0)
        page.cleanup()
        seen++; chars += size
        if (size < 40) blank++
    }
    return chars / seen < 120 && blank > seen * 0.6
}

export async function convertPdf(buf, { fallbackTitle }) {
    const doc = await open(buf)
    const info = (await doc.getMetadata().catch(() => null))?.info ?? {}
    const cover = await renderPage(doc, 1, 700).catch(() => null)
    const scan = { cover, pages: 'original', note: 'Это скан без текстового слоя, поэтому книга открывается страницами.' }
    const title = info.Title && !/\.(docx?|indd|qxd|tex|dvi|pmd)$|^(untitled|microsoft word|без имени)/i.test(info.Title) ? info.Title.trim() : ''
    const meta = { title, author: (info.Author ?? '').trim(), description: '', subjects: [info.Subject, info.Keywords].filter(Boolean) }
    if (await looksScanned(doc)) {
        await doc.loadingTask.destroy()
        return { meta, ...scan }
    }
    const images = new ImageStore()
    const refs = new Map()
    const pages = []
    let chars = 0
    for (let n = 1; n <= doc.numPages; n++) {
        const page = await doc.getPage(n)
        const viewport = page.getViewport({ scale: 1 })
        const ops = await page.getOperatorList()
        const content = await page.getTextContent({ disableNormalization: false })
        const fonts = new Map()
        for (const name of new Set(content.items.map(i => i.fontName).filter(Boolean))) {
            let f = null
            try { f = page.commonObjs.get(name) } catch { /* шрифт не загружен */ }
            fonts.set(name, { bold: f?.bold || f?.black || /bold|black|semibold/i.test(f?.name ?? ''), italic: f?.italic || /italic|oblique/i.test(f?.name ?? '') })
        }
        const lines = pageLines(content, viewport, fonts)
        const pageChars = lines.reduce((s, l) => s + l.text.length, 0)
        chars += pageChars
        const pics = []
        for (const im of await pageImages(page, ops, viewport)) {
            // Картинка во всю страницу под текстом — это скан или фон, а не иллюстрация.
            if (im.w * im.h > viewport.width * viewport.height * 0.8 && pageChars > 200) continue
            const id = typeof im.ref === 'string' ? (im.ref.startsWith('g_') ? im.ref : `${n}:${im.ref}`) : null
            if (!id || !refs.has(id)) {
                const obj = typeof im.ref === 'string' ? await getObj(page, im.ref) : im.ref
                const data = obj ? encodeImage(obj) : null
                const name = data ? images.add(data) : null
                if (id) refs.set(id, { name, uses: 0 })
                if (!name) continue
                im.name = name
            }
            const r = id ? refs.get(id) : null
            if (r) { r.uses++; im.name = r.name; im.shared = r }
            if (im.name) pics.push(im)
        }
        pages.push({ index: n - 1, width: viewport.width, height: viewport.height, lines, pics, chars: pageChars })
        page.cleanup()
        if (n % 20 === 0) await doc.cleanup()
    }
    const count = doc.numPages
    const outline = await outlineChapters(doc)
    await doc.loadingTask.destroy()

    const scanned = chars / count < 120 && pages.filter(p => p.chars < 40).length > count * 0.6
    if (scanned) return { meta, ...scan }

    dropRunningHeads(pages)
    const all = pages.flatMap(p => p.lines)
    const text = all.map(l => l.text).join(' ')
    meta.language = guessLanguage(text)
    const body = mode(all.map(l => [l.size, l.text.length]), 0.5) || 10
    const spacing = median(pages.flatMap(p => p.lines.slice(1).map((l, i) => l.y - p.lines[i].y).filter(d => d > body * 0.8 && d < body * 3))) || body * 1.3
    // Слова с настоящим дефисом («кто-то») встречаются в тексте и без переноса строки.
    const hyphenated = new Set([...text.matchAll(/[\p{L}]+-[\p{L}]+/gu)].map(m => m[0].toLowerCase()))
    const sizes = [...new Set(all.filter(l => l.size > body * 1.15 && l.text.length < 140).map(l => Math.round(l.size)))].sort((a, b) => b - a)
    const headLevel = l => {
        if (l.text.length > 140 || !/[\p{L}\d]/u.test(l.text)) return 0
        if (l.size > body * 1.15) return Math.min(3, sizes.findIndex(s => s <= Math.round(l.size)) + 1)
        if (looksLikeHeading(l.text) && l.text.length > 3) return 2
        if (l.bold && l.text.length < 80 && !/[.,;:]$/.test(l.text)) return 3
        return 0
    }

    const blocks = []
    let para = null
    const flush = () => { if (para) blocks.push(para); para = null }
    for (const p of pages) {
        const pics = p.pics.filter(i => !(i.shared && i.shared.uses > Math.max(4, count * 0.2))).sort((a, b) => a.y - b.y)
        const left = mode(p.lines.map(l => [l.x, l.text.length]), 2)
        const column = l => p.lines.filter(o => Math.abs(o.x - l.x) < p.width * 0.12)
        let prev = null
        const placePics = y => {
            while (pics.length && pics[0].y + pics[0].h / 2 < y) {
                flush()
                blocks.push({ type: 'img', name: pics.shift().name, page: p.index })
                prev = null
            }
        }
        for (const l of p.lines) {
            placePics(l.y)
            const level = headLevel(l)
            if (level) {
                l.heading = true
                const same = para?.type === 'h' && para.level === level && prev && l.y - prev.y < l.size * 2 && l.y > prev.y
                if (same) para.html += ` ${lineHtml(l)}`
                else { flush(); para = { type: 'h', level, html: lineHtml(l), page: p.index } }
                if (same) para.text += ` ${l.text}`; else para.text = l.text
                prev = l
                continue
            }
            if (para?.type === 'h') flush()
            const col = column(l)
            const right = Math.max(...col.map(o => o.right))
            const colLeft = col.length > 3 ? mode(col.map(o => [o.x, 1]), 2) : left
            const indented = l.x > colLeft + body * 0.7 && l.x < colLeft + body * 5
            const bullet = /^([•▪■●◦–—-]|\d{1,2}[.)])\s/.test(l.text)
            const ended = para && /[.!?…:;»”")]$/.test(para.text)
            let fresh = !para
            if (para && prev) {
                const gap = l.y - prev.y
                fresh = gap > spacing * 1.45 || (indented && !(prev.x > colLeft + body * 0.7)) || (bullet && ended)
                    || (ended && prev.right < right - body * 3) || (gap < 0 && ended && indented)
            } else if (para) fresh = indented || (ended && /^[\p{Lu}«"“—–\d]/u.test(l.text) && (para.short || indented))
            if (fresh) { flush(); para = { type: 'p', html: lineHtml(l), text: l.text, page: p.index } }
            else {
                const m = /([\p{L}]+)[-\u00ad\u2010]$/u.exec(para.text)
                const next = /^(\p{Ll}[\p{L}]*)/u.exec(l.text)
                if (m && next) {
                    const keep = !para.text.endsWith('\u00ad') && hyphenated.has(`${m[1]}-${next[1]}`.toLowerCase())
                    if (!keep) para.html = para.html.replace(/[-\u00ad\u2010]((?:<\/[^>]+>)*)$/, '$1')
                    para.html += lineHtml(l)
                    para.text = (keep ? para.text : para.text.slice(0, -1)) + l.text
                } else { para.html += ` ${lineHtml(l)}`; para.text += ` ${l.text}` }
                para.html = para.html.replace(/<\/(em|strong)>(\s*)<\1>/g, '$2')
            }
            para.short = l.right < right - body * 3
            prev = l
        }
        placePics(Infinity)
    }
    flush()

    // Главы: сначала оглавление PDF, затем заголовки, иначе ровные куски.
    const chapters = []
    const start = (t, hidden) => chapters.push({ title: t, html: [], sub: [], hidden })
    const push = b => {
        if (!chapters.length) start(title || fallbackTitle)
        const c = chapters.at(-1)
        if (b.type === 'img') c.html.push(`<figure><img src="${b.name}" alt=""/></figure>`)
        else if (b.type === 'h') c.html.push(`<h${b.level + 1}>${b.html}</h${b.level + 1}>`)
        else c.html.push(`<p>${b.html}</p>`)
    }
    const norm = s => s.toLowerCase().replace(/[^\p{L}\d]+/gu, '')
    const tops = outline.filter(o => o.depth === 0)
    if (outline.length > 1) {
        const list = tops.length > 1 ? outline : outline.map(o => ({ ...o, depth: 0 }))
        const queue = [...list]
        const matches = (b, o) => b.type === 'h' && norm(o.title).length > 1 && (norm(b.text).includes(norm(o.title)) || norm(o.title).includes(norm(b.text)))
        blocks.forEach((b, i) => {
            while (queue.length && (b.page > queue[0].page || (b.page === queue[0].page
                && (matches(b, queue[0]) || !blocks.slice(i).some(x => x.page === b.page && matches(x, queue[0])))))) {
                const o = queue.shift()
                if (o.depth === 0 || !chapters.length) start(o.title)
                else {
                    const id = `s${chapters.length}-${chapters.at(-1).sub.length + 1}`
                    chapters.at(-1).sub.push({ title: o.title, id })
                    chapters.at(-1).html.push(`<div id="${id}"></div>`)
                }
            }
            push(b)
        })
    } else {
        const heads = blocks.filter(b => b.type === 'h')
        const per = l => heads.filter(h => h.level === l).length
        const lv = [1, 2, 3].find(l => per(l) > 1 && per(l) <= Math.max(6, count * 0.7)) ?? 0
        let size = 0
        for (const b of blocks) {
            if (lv && b.type === 'h' && b.level <= lv) {
                const c = chapters.at(-1)
                // Титульная страница из нескольких крупных строк — одна глава.
                if (!c || c.html.some(h => !h.startsWith('<h'))) start(b.text)
                else c.title = b.text
                size = 0
            } else if (size > 120_000) { start(`Страница ${b.page + 1}`, !!lv); size = 0 }
            push(b)
            size += b.html?.length ?? 0
        }
    }
    const out = chapters.map(c => ({ ...c, html: c.html.join('\n') })).filter(c => c.html)
    return {
        meta, cover, pages: 'original',
        flow: { ext: 'epub', data: buildEpub({ ...meta, title: meta.title || fallbackTitle, chapters: out, images }) },
    }
}
