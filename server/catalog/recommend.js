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
    const all = [...langs.values()].reduce((s, n) => s + n, 0) || 1
    return { genres: top(genres), authors: top(authors), langs: top(langs), weight: g => genres.get(g) ?? 0, langShare: l => (langs.get(l) ?? 0) / all }
}

const norm = s => s.toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\d]+/gu, ' ').trim()
export const sameKey = b => `${norm(b.title.split(/[:;(]/)[0])}|${norm(b.author).split(' ').at(-1)}`

/** Один и тот же текст и больше двух книг одного автора подряд в ряду ни к чему. */
export function variety(list, limit = 20, skip = new Set()) {
    const seen = new Set(skip), perAuthor = new Map()
    return list.filter(c => {
        const k = sameKey(c), n = perAuthor.get(c.author) ?? 0
        if (seen.has(k) || (c.author && n >= 2)) return false
        seen.add(k)
        perAuthor.set(c.author, n + 1)
        return true
    }).slice(0, limit)
}

/** Чередует списки: по одной книге из каждого. */
export const interleave = lists => Array.from({ length: Math.max(0, ...lists.map(l => l.length)) }, (_, i) => lists.flatMap(l => l[i] ?? [])).flat()

/** Отбирает из кандидатов то, чего ещё нет на полке, ближайшее ко вкусу — первым. */
export function pick(candidates, shelf, t, limit = 20) {
    const total = t.genres.reduce((s, g) => s + t.weight(g), 0) || 1
    const score = c => 2 * c.genres.reduce((s, g) => s + t.weight(g), 0) / total + c.popularity + 2 * t.langShare(c.language)
        + (t.authors.some(a => norm(a) === norm(c.author)) ? 1 : 0)
    return variety([...candidates].sort((a, b) => score(b) - score(a)), limit, shelf.map(sameKey))
}
