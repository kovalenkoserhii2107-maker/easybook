import fs from 'node:fs/promises'
import path from 'node:path'
import mammoth from 'mammoth'
import WordExtractor from 'word-extractor'
import { marked } from 'marked'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { unzip, zipNames, UserError } from './zip.js'
import { decodeText, textToChapters, guessLanguage } from './text.js'
import { buildEpub, ImageStore, sniffImage } from './epub-build.js'
import { htmlToChapters } from './html.js'
import { convertFb2 } from './fb2.js'
import { convertEpub } from './epub.js'
import { convertMobi, isMobi } from './mobi.js'
import { rtfToHtml } from './rtf.js'
import { odtToHtml } from './odt.js'
import { convertComic } from './comics.js'

const BOOK_EXT = /\.(epub|fb2|mobi|azw3?|prc|pdf|djvu?|docx?|rtf|odt|txt|md|markdown|html?|xhtml|cbz|cbr)$/i

/** Тип определяем по содержимому, расширение — только подсказка. */
export function detectFormat(buf, name) {
    const ext = path.extname(name).slice(1).toLowerCase()
    const head = buf.subarray(0, 4096)
    const latin = head.toString('latin1')
    if (latin.startsWith('PK\x03\x04')) {
        const names = zipNames(buf)
        if (names.includes('META-INF/container.xml')) return 'epub'
        if (names.includes('word/document.xml')) return 'docx'
        if (names.includes('content.xml')) return 'odt'
        if (names.some(n => /\.opf$/i.test(n))) return 'epub'
        const books = names.filter(n => BOOK_EXT.test(n))
        const imgs = names.filter(n => /\.(jpe?g|png|gif|webp)$/i.test(n))
        if (ext === 'cbz' || (imgs.length && !books.length)) return 'cbz'
        const html = books.filter(n => /\.x?html?$/i.test(n))
        if (html.length && html.length + imgs.length >= names.length * 0.6 && !books.some(n => !/\.(x?html?|txt|md)$/i.test(n))) return 'htmlzip'
        if (books.length) return 'zip'
        throw new UserError('В архиве не нашлось ни одной книги.')
    }
    if (latin.startsWith('Rar!')) return 'cbr'
    if (latin.slice(0, 1024).includes('%PDF-')) return 'pdf'
    if (latin.startsWith('AT&TFORM')) return 'djvu'
    if (isMobi(buf)) return ext === 'azw3' ? 'azw3' : 'mobi'
    if (latin.startsWith('{\\rtf')) return 'rtf'
    if (head[0] === 0xd0 && head[1] === 0xcf) return 'doc'
    if (latin.startsWith('ITSF')) throw new UserError('Формат CHM пока не поддерживается. Переведите файл в EPUB, например в Calibre.')
    if (sniffImage(buf)) throw new UserError('Это картинка, а не книга.')
    const start = decodeText(Buffer.from(head)).trimStart().slice(0, 1500)
    if (/<FictionBook[\s>]/i.test(start)) return 'fb2'
    if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)?<(!doctype html|html|head|body)/i.test(start) || /^x?html?$/.test(ext)) return 'html'
    if (/^(md|markdown)$/.test(ext)) return 'md'
    const zeros = head.filter(b => b === 0).length
    if (['txt', 'text', ''].includes(ext) || (zeros < 3 && !/[\u0001-\u0008\u000e-\u001a]/.test(start))) return 'txt'
    throw new UserError(`Формат${ext ? ` .${ext}` : ''} не поддерживается.`)
}

const nameMeta = filename => {
    const base = path.basename(filename).replace(/\.zip$/i, '').replace(BOOK_EXT, '')
        .replace(/[\s_-]*(royallib\.\w+|librebook|z-lib\.\w+|libgen\.\w+)\)?$/i, '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim()
    const m = /^(.{3,60}?)\s+[-–—]\s+(.{2,})$/.exec(base)
    return m ? { author: m[1], title: m[2] } : { author: '', title: base || 'Без названия' }
}

const plain = html => html.replace(/<[^>]*>/g, ' ')

function fromHtml(html, images, guess, extra = {}) {
    const { chapters, title } = htmlToChapters(html, { images, resolve: extra.resolve, fallbackTitle: extra.meta?.title || guess.title })
    const text = plain(chapters.map(c => c.html).join(' '))
    if (!text.trim() && !images.files.size) throw new UserError('В файле нет текста.')
    const meta = { ...extra.meta, language: guessLanguage(text) }
    meta.title ||= title
    return { meta, note: extra.note, flow: { ext: 'epub', data: buildEpub({ ...meta, title: meta.title || guess.title, author: meta.author || guess.author, chapters, images }) } }
}

async function convertByFormat(format, buf, { filename, file, workDir }) {
    const guess = nameMeta(filename)
    const images = new ImageStore()
    // Картинки mammoth, RTF и ODT уже лежат в копилке — ссылки на них пропускаем как есть.
    const stored = src => images.files.get(src)?.data
    const viaStore = (html, extra) => {
        const keep = new ImageStore()
        return fromHtml(html, keep, guess, { ...extra, resolve: stored })
    }
    switch (format) {
        case 'fb2': return convertFb2(buf)
        case 'epub': return convertEpub(buf)
        case 'mobi': case 'azw3': return convertMobi(buf)
        case 'cbz': case 'cbr': return convertComic(buf, format)
        case 'pdf': return (await import('./pdf.js')).convertPdf(buf, { fallbackTitle: guess.title })
        case 'djvu': return (await import('./djvu.js')).convertDjvu(file, workDir, guess.title)
        case 'docx': {
            const { value } = await mammoth.convertToHtml({ buffer: buf }, {
                styleMap: ["p[style-name='Title'] => h1:fresh", "p[style-name='Название'] => h1:fresh"],
                convertImage: mammoth.images.imgElement(async im => ({ src: images.add(await im.readAsBuffer()) ?? '' })),
            })
            const core = unzip(buf, n => n === 'docProps/core.xml')['docProps/core.xml']
            const xml = core ? new TextDecoder().decode(core) : ''
            const get = t => (new RegExp(`<${t}[^>]*>([^<]*)</${t}>`).exec(xml)?.[1] ?? '').replace(/&amp;/g, '&').trim()
            return viaStore(value, { meta: { title: get('dc:title'), author: get('dc:creator') } })
        }
        case 'odt': { const r = odtToHtml(buf, images); return viaStore(r.html, { meta: r.meta }) }
        case 'rtf': { const r = rtfToHtml(buf, images); return viaStore(r.html, { meta: r.meta }) }
        case 'html': return fromHtml(decodeText(buf), images, guess)
        case 'md': return fromHtml(marked.parse(decodeText(buf), { async: false }), images, guess)
        case 'htmlzip': {
            const files = unzip(buf)
            const names = Object.keys(files).filter(n => /\.x?html?$/i.test(n)).sort(new Intl.Collator('ru', { numeric: true }).compare)
            const byBase = new Map(Object.keys(files).map(n => [path.posix.basename(n), files[n]]))
            const html = names.map(n => /<body[^>]*>([\s\S]*?)<\/body>/i.exec(decodeText(Buffer.from(files[n])))?.[1] ?? decodeText(Buffer.from(files[n]))).join('\n')
            return fromHtml(html, images, guess, { resolve: src => byBase.get(path.posix.basename(decodeURIComponent(src))) })
        }
        case 'doc': {
            const doc = await new WordExtractor().extract(buf)
            const chapters = textToChapters(doc.getBody(), guess.title)
            const language = guessLanguage(doc.getBody())
            return { meta: { language }, note: 'Из старого формата .doc извлекается только текст. Чтобы сохранить картинки, пересохраните файл как .docx.', flow: { ext: 'epub', data: buildEpub({ ...guess, language, chapters }) } }
        }
        case 'txt': {
            const text = decodeText(buf)
            if (!text.trim()) throw new UserError('В файле нет текста.')
            const language = guessLanguage(text)
            return { meta: { language }, flow: { ext: 'epub', data: buildEpub({ ...guess, language, chapters: textToChapters(text, guess.title) }) } }
        }
        case 'zip': {
            const names = zipNames(buf).filter(n => BOOK_EXT.test(n))
            if (names.length > 1) throw new UserError(`В архиве ${names.length} книг. Распакуйте его и загрузите книги по отдельности.`)
            const inner = Buffer.from(unzip(buf, n => n === names[0])[names[0]])
            const innerFile = path.join(workDir, 'inner')
            await fs.writeFile(innerFile, inner)
            const innerFormat = detectFormat(inner, names[0])
            if (innerFormat === 'zip') throw new UserError('Архив внутри архива не поддерживается.')
            const r = await convertByFormat(innerFormat, inner, { filename: names[0], file: innerFile, workDir })
            const ext = innerFormat
            if (r.flow === 'original') r.flow = { ext, data: inner }
            if (r.pages === 'original') r.pages = { ext, data: inner }
            return { ...r, format: innerFormat }
        }
    }
    throw new UserError('Формат не поддерживается.')
}

export async function normalizeCover(data) {
    try {
        const img = await loadImage(Buffer.from(data))
        if (img.width < 40 || img.height < 40) return null
        const k = Math.min(1, 640 / img.width)
        const canvas = createCanvas(Math.round(img.width * k), Math.round(img.height * k))
        const ctx = canvas.getContext('2d')
        ctx.fillStyle = '#fff'
        ctx.fillRect(0, 0, canvas.width, canvas.height)
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
        return { data: canvas.toBuffer('image/jpeg', 86), ratio: canvas.width / canvas.height }
    } catch { return null }
}

/**
 * Разбирает загруженный файл и кладёт рядом всё, что нужно читалке:
 * flow.* — текст, который подстраивается под экран, pages.* — страницы как в оригинале.
 */
export async function ingest({ file, filename, outDir }) {
    const buf = await fs.readFile(file)
    if (!buf.length) throw new UserError('Файл пустой.')
    const workDir = await fs.mkdtemp(path.join(outDir, 'work-'))
    try {
        const outer = detectFormat(buf, filename)
        const r = await convertByFormat(outer, buf, { filename, file, workDir })
        const format = r.format ?? outer
        const guess = nameMeta(filename)
        const original = path.basename(file)
        const save = async (v, base) => {
            if (!v) return null
            if (v === 'original') return original
            const name = `${base}.${v.ext}`
            await fs.writeFile(path.join(outDir, name), v.data)
            return name
        }
        const flowFile = await save(r.flow, 'flow')
        const pagesFile = await save(r.pages, 'pages')
        const cover = r.cover ? await normalizeCover(r.cover) : null
        if (cover) await fs.writeFile(path.join(outDir, 'cover.jpg'), cover.data)
        const m = r.meta ?? {}
        return {
            format: format === 'htmlzip' ? 'html' : format,
            title: (m.title || guess.title).slice(0, 300),
            author: (m.author || (m.title ? '' : guess.author)).slice(0, 300),
            language: m.language ?? '',
            description: (m.description ?? '').slice(0, 5000),
            subjects: m.subjects ?? [],
            note: r.note ?? null,
            flowFile, pagesFile,
            coverFile: cover ? 'cover.jpg' : null,
            coverRatio: cover?.ratio ?? null,
            // Первая страница PDF — обложка «на крайний случай»: настоящая из каталога лучше.
            weakCover: format === 'pdf' || format === 'djvu',
        }
    } finally {
        await fs.rm(workDir, { recursive: true, force: true })
    }
}
