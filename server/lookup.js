import { config } from './config.js'
import { mapSubjects } from './genres.js'

const norm = s => String(s ?? '').toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\d]+/gu, ' ').trim()
const words = s => new Set(norm(s).split(' ').filter(w => w.length > 1))

/** Насколько найденная книга похожа на нашу: чужая обложка хуже, чем никакой. */
export function matchScore(book, found) {
    const main = s => norm(String(s).replace(/\(.*?\)/g, ' ').split(/[:.]/)[0]) || norm(s)
    const a = words(main(book.title)), b = words(main(found.title))
    if (!a.size || !b.size) return 0
    const common = [...a].filter(w => b.has(w)).length
    const title = (2 * common) / (a.size + b.size)
    const last = [...words(book.author)].filter(w => w.length > 2)
    if (!last.length) return title * 0.8
    const fa = words((found.authors ?? []).join(' '))
    const author = last.some(w => fa.has(w)) ? 1 : 0
    return title * 0.6 + author * 0.4
}

const cleanTitle = t => t.replace(/\(.*?\)|\[.*?\]/g, ' ').replace(/\s+/g, ' ').trim()

/** Обложки и рубрики из Open Library и Google Books. */
export async function lookupBook(cachedJson, book) {
    const title = cleanTitle(book.title)
    const author = book.author.split(',')[0]
    const ol = async () => {
        const p = new URLSearchParams({ title, limit: '12', fields: 'title,author_name,cover_i,subject' })
        if (author) p.set('author', author)
        const { docs = [] } = await cachedJson(`https://openlibrary.org/search.json?${p}`)
        return docs.map(d => ({
            title: d.title, authors: d.author_name ?? [], subjects: d.subject ?? [], source: 'Open Library',
            cover: d.cover_i > 0 ? `https://covers.openlibrary.org/b/id/${d.cover_i}-L.jpg` : null,
            thumb: d.cover_i > 0 ? `https://covers.openlibrary.org/b/id/${d.cover_i}-M.jpg` : null,
        }))
    }
    const google = async () => {
        const p = new URLSearchParams({ q: `intitle:"${title}"${author ? ` inauthor:"${author.split(' ').at(-1)}"` : ''}`, maxResults: '12', printType: 'books' })
        if (config.googleBooksKey) p.set('key', config.googleBooksKey)
        const { items = [] } = await cachedJson(`https://www.googleapis.com/books/v1/volumes?${p}`)
        return items.map(({ volumeInfo: v }) => {
            const img = v.imageLinks?.thumbnail?.replace(/^http:/, 'https:').replace('&edge=curl', '')
            return { title: v.title, authors: v.authors ?? [], subjects: v.categories ?? [], description: v.description, source: 'Google Books', cover: img ?? null, thumb: img ?? null }
        })
    }
    const results = await Promise.allSettled([ol(), google()])
    const found = results.flatMap(r => r.status === 'fulfilled' ? r.value : [])
        .map(f => ({ ...f, score: matchScore(book, f) })).sort((a, b) => b.score - a.score)
    const good = found.filter(f => f.score >= 0.7)
    return {
        offline: results.every(r => r.status === 'rejected'),
        covers: found.filter(f => f.cover && f.score >= 0.4),
        best: good.filter(f => f.cover).slice(0, 3).map(f => f.cover),
        genres: mapSubjects(good.slice(0, 3).flatMap(f => f.subjects)),
        description: good.find(f => f.description)?.description ?? '',
    }
}
