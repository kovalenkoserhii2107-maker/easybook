/** Веса жанров и авторов по полке: дочитанное и начатое важнее просто добавленного. */
export function taste(shelf) {
    const genres = new Map(), authors = new Map(), langs = new Map()
    for (const b of shelf) {
        const w = b.finishedAt ? 3 : b.progress > 0.1 ? 2 : b.progress > 0 ? 1.3 : 1
        const bump = (m, k) => k && m.set(k, (m.get(k) ?? 0) + w)
        b.genres.forEach(g => bump(genres, g))
        b.author.split(',').forEach(a => bump(authors, a.trim()))
        bump(langs, b.language)
    }
    const top = m => [...m].sort((a, b) => b[1] - a[1]).map(([k]) => k)
    return { genres: top(genres), authors: top(authors), langs: top(langs), weight: g => genres.get(g) ?? 0 }
}

const norm = s => s.toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\d]+/gu, ' ').trim()
export const sameKey = b => `${norm(b.title.split(/[:;(]/)[0])}|${norm(b.author).split(' ').at(-1)}`

/** Отбирает из кандидатов непрочитанное и чередует авторов, чтобы ряд не был однообразным. */
export function pick(candidates, shelf, t, limit = 18) {
    const have = new Set(shelf.map(sameKey))
    const unique = new Map()
    for (const c of candidates) {
        const k = sameKey(c)
        if (!have.has(k) && !unique.has(k)) unique.set(k, c)
    }
    const score = c => c.genres.reduce((s, g) => s + t.weight(g), 0) * 2 + Math.log10((c.popularity ?? 0) + 10)
        + (t.authors.some(a => norm(a) === norm(c.author)) ? 4 : 0)
    const perAuthor = new Map()
    return [...unique.values()].sort((a, b) => score(b) - score(a)).filter(c => {
        const n = perAuthor.get(c.author) ?? 0
        perAuthor.set(c.author, n + 1)
        return n < 2
    }).slice(0, limit)
}
