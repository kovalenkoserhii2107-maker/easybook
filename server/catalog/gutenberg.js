import { genreById, mapSubjects } from '../genres.js'

// «Austen, Jane» → «Jane Austen»
const flip = name => name.replace(/\s*\([^)]*\)/g, '').split(', ').slice(0, 2).reverse().join(' ')

const card = b => {
    const f = b.formats ?? {}
    return {
        source: 'gutenberg', id: String(b.id),
        title: b.title.replace(/\s*[\r\n]+\s*/g, '. ').replace(/\s*[:;]?\s*\$b\s*/g, ': '),
        author: (b.authors ?? []).map(a => flip(a.name)).join(', '),
        language: b.languages?.[0] ?? '',
        cover: f['image/jpeg']?.replace(/^http:/, 'https:') ?? null,
        genres: mapSubjects([...(b.bookshelves ?? []), ...(b.subjects ?? [])]),
        description: (b.summaries?.[0] ?? '').replace(/\s*\(This is an automatically generated summary\.\)\s*$/i, ''),
        popularity: b.download_count ?? 0,
        readable: !!f['application/epub+zip'],
        authorsRaw: (b.authors ?? []).map(a => a.name),
    }
}

export function makeGutenberg(cachedJson) {
    const query = async (params, ttl) => {
        const p = new URLSearchParams({ copyright: 'false', mime_type: 'application/epub', ...params })
        const r = await cachedJson(`https://gutendex.com/books/?${p}`, { ttl, timeout: 25_000 })
        return { books: r.results.map(card).filter(b => b.readable), next: !!r.next }
    }
    return {
        id: 'gutenberg', name: 'Project Gutenberg',
        search({ q, genre, lang, page = 1 }) {
            const params = { page: String(page) }
            if (q) params.search = q
            const topic = genreById(genre)?.topic
            if (genre && !topic) return { books: [], next: false }
            if (topic) params.topic = topic
            if (lang) params.languages = lang
            return query(params)
        },
        popular: ({ genre, lang } = {}) => query({ ...(genre && { topic: genreById(genre)?.topic ?? genre }), ...(lang && { languages: lang }) }),
        byAuthor: name => query({ search: name }),
        async details(id) {
            if (!/^\d+$/.test(id)) return null
            return card(await cachedJson(`https://gutendex.com/books/${id}/`, { ttl: 7 * 24 * 3600_000, timeout: 25_000 }))
        },
        file: id => ({ url: `https://www.gutenberg.org/ebooks/${id}.epub3.images`, fallback: `https://www.gutenberg.org/ebooks/${id}.epub.images`, name: `pg${id}.epub` }),
    }
}
