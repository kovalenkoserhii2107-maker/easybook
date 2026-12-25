import { gunzipSync } from 'node:zlib'
import { mapSubjects } from '../genres.js'

const LIST = 'https://www.gutenberg.org/cache/epub/feeds/pg_catalog.csv.gz'
const TOP = 'https://www.gutenberg.org/browse/scores/top'

export function* csvRows(text) {
    let row = [], cell = '', quoted = false
    for (let i = 0; i < text.length; i++) {
        const c = text[i]
        if (quoted) {
            if (c !== '"') cell += c
            else if (text[i + 1] === '"') { cell += '"'; i++ } else quoted = false
        } else if (c === '"') quoted = true
        else if (c === ',') { row.push(cell); cell = '' }
        else if (c === '\n') { row.push(cell.replace(/\r$/, '')); yield row; row = []; cell = '' }
        else cell += c
    }
    if (cell || row.length) yield [...row, cell]
}

/** «Austen, Jane, 1775-1817; Smith, John [Editor]» → «Jane Austen» */
export function authors(raw) {
    const people = raw.split(';').map(s => s.trim()).filter(Boolean)
    const main = people.filter(s => !/\[[^\]]+\]\s*$/.test(s) || /\[Author\]/i.test(s))
    return (main.length ? main : people.slice(0, 1)).slice(0, 3).map(s => s.replace(/\s*\[[^\]]*\]|\s*\([^)]*\)/g, '')
        .replace(/,?\s*(active|approximately|circa|ca\.|born|died)?\s*-?\d{1,4}\??( BCE?| CE)?\??(-.*)?$/i, '')
        .split(/,\s*/).filter(p => p && !/^\d|^(Sir|Lord|Baron|Mrs\.?|Dr\.?|Jr\.?|graf|kniaz|Saint)$/i.test(p)).slice(0, 2).reverse().join(' ')).join(', ')
}

/** Скачивания за последние 30 дней из общего топа Gutenberg: id → место от 1. */
export function topRanks(html) {
    const lists = html.split(/<h2 id="books-last/).slice(1)
    const ranks = new Map()
    for (const l of [...lists].reverse()) for (const m of l.split('</ol>')[0].matchAll(/\/ebooks\/(\d+)"/g)) if (!ranks.has(m[1])) ranks.set(m[1], ranks.size + 1)
    return ranks
}

/**
 * Место в топе известно только для сотни с небольшим книг. Остальные упорядочиваем по косвенным признакам:
 * списки классики и бестселлеров, затем номер (в Gutenberg первыми оцифровывали самые известные книги).
 */
function popularity(id, shelves, rank) {
    if (rank) return 1 - rank / 400
    const s = (/Best Books Ever/.test(shelves) ? 0.25 : 0) + (/Harvard Classics/.test(shelves) ? 0.1 : 0)
        + (/Classics of Literature/.test(shelves) ? 0.12 : 0) + (/Bestsellers/.test(shelves) ? 0.08 : 0)
    return s + 0.1 / (1 + id / 4000)
}

export function parseCatalog(csv, topHtml) {
    const ranks = topRanks(topHtml), rows = []
    for (const [id, type, , title, lang, people, subjects, , shelves] of csvRows(csv)) {
        if (type !== 'Text' || !title || title === 'No title') continue
        const genres = mapSubjects([...(shelves ?? '').split(';'), ...(subjects ?? '').split(';')].map(s => s.replace(/^\s*Category:\s*/, '')), 5)
        if (/Bestsellers/.test(shelves)) genres.push('bestseller')
        rows.push({
            source: 'gutenberg', id, language: lang.split(';')[0].trim(), genres, author: authors(people ?? ''),
            title: title.replace(/\s*[\r\n]+\s*/g, ' ').replace(/\s*[:;]?\s*\$b\s*/g, ': ').trim(), popularity: popularity(Number(id), shelves ?? '', ranks.get(id)),
        })
    }
    return rows
}

const unescape = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&amp;/g, '&')

export const gutenberg = {
    id: 'gutenberg', name: 'Project Gutenberg',
    /** Каталог обновляется у них раз в неделю, топ — каждый день. */
    async load(request) {
        const [list, top] = await Promise.all([
            request(LIST, { timeout: 120_000, maxBytes: 60 * 1024 * 1024 }),
            request(TOP).catch(() => null),
        ])
        return parseCatalog(gunzipSync(list.data).toString('utf8'), top?.data.toString('utf8') ?? '')
    },
    cover: id => `https://www.gutenberg.org/cache/epub/${id}/pg${id}.cover.medium.jpg`,
    page: id => `https://www.gutenberg.org/ebooks/${id}`,
    async description(id, request) {
        const { data } = await request(`https://www.gutenberg.org/cache/epub/${id}/pg${id}.rdf`)
        const text = /<pgterms:marc520>([\s\S]*?)<\/pgterms:marc520>/.exec(data.toString('utf8'))?.[1] ?? ''
        return unescape(text).replace(/\s*\(This is an automatically generated summary\.\)\s*$/i, '').trim()
    },
    files: id => ({ urls: [`https://www.gutenberg.org/ebooks/${id}.epub3.images`, `https://www.gutenberg.org/ebooks/${id}.epub.images`, `https://www.gutenberg.org/ebooks/${id}.epub.noimages`], name: `pg${id}.epub` }),
}
