import fs from 'node:fs/promises'
import { gunzipSync } from 'node:zlib'
import { strFromU8, strToU8, zipSync } from 'fflate'
import { unzip } from '../convert/zip.js'

const SNAPSHOT = new URL('./wikisource.json.gz', import.meta.url)
const split = id => [id.slice(0, 2), id.slice(3)]

/** Викитека вкладывает в каждую книгу 8 МБ шрифтов, титул с логотипом и справку о себе. Оставляем только книгу. */
export function trimExport(buf) {
    const files = unzip(buf)
    const drop = n => /\/fonts\/|\/title\.xhtml$|\/about\.xhtml$|Wikisource-logo/.test(n)
    const opf = Object.keys(files).find(n => n.endsWith('.opf'))
    if (!opf || !Object.keys(files).some(n => /\/c\d+_[^/]*\.xhtml$/.test(n))) return null
    const out = {}
    for (const [n, data] of Object.entries(files)) {
        if (drop(n)) continue
        let d = data
        if (n === opf) d = strToU8(strFromU8(data).replace(/<item [^>]*href="(?:fonts\/|title\.xhtml|about\.xhtml|images\/Wikisource-logo)[^>]*\/>/g, '').replace(/<itemref idref="(?:title|about)"[^>]*\/>/g, ''))
        else if (n.endsWith('main.css')) d = strToU8(strFromU8(data).replace(/@font-face\s*\{[^}]*\}/g, '').replace(/body\s*\{\s*font-family:[^}]*\}/g, ''))
        else if (n.endsWith('nav.xhtml')) d = strToU8(strFromU8(data).replace(/<li[^>]*>\s*<a href="(?:title|about)\.xhtml"[^>]*>[^<]*<\/a>\s*<\/li>/g, ''))
        else if (n.endsWith('toc.ncx')) d = strToU8(strFromU8(data).replace(/<navPoint(?:(?!<\/navPoint>)[\s\S])*?src="(?:title|about)\.xhtml"[\s\S]*?<\/navPoint>/g, ''))
        out[n] = n === 'mimetype' ? [d, { level: 0 }] : d
    }
    return Buffer.from(zipSync(out, { level: 6 }))
}

export const wikisource = {
    id: 'wikisource', name: 'Викитека',
    /** Готовый снимок каталога: Викитека ограничивает частые запросы, собирать его на лету нельзя. */
    async load() {
        const { rows } = JSON.parse(gunzipSync(await fs.readFile(SNAPSHOT)).toString('utf8'))
        const rank = {}
        return rows.map(r => {
            const n = rank[r.lang] = (rank[r.lang] ?? 0) + 1
            return {
                source: 'wikisource', id: `${r.lang}:${r.page}`, language: r.lang, title: r.title, author: r.author, genres: r.genres,
                popularity: r.views ? 1 / (1 + n / 400) : Math.min(0.1, r.bytes / 2e7),
            }
        })
    },
    cover: () => null,
    page: id => { const [lang, page] = split(id); return `https://${lang}.wikisource.org/wiki/${encodeURIComponent(page.replace(/ /g, '_'))}` },
    description: async () => '',
    files: id => {
        const [lang, page] = split(id)
        return { urls: [`https://ws-export.wmcloud.org/?${new URLSearchParams({ format: 'epub', lang, page })}`], name: `${page.replace(/[\\/:*?"<>|]/g, ' ')}.epub`, prepare: trimExport }
    },
}
