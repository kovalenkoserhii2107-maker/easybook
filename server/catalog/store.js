import { fold } from './text.js'

const PAGE = 36
const card = r => ({
    source: r.source, id: r.id, title: r.title, author: r.author, language: r.language, popularity: r.popularity,
    genres: r.genres.split(' ').filter(g => g && g !== 'bestseller'),
})

/**
 * Каталог открытых библиотек лежит в своей базе: поиск мгновенный и не зависит от чужих серверов.
 * popularity от 0 до 1 считается внутри каждой библиотеки, поэтому их можно смешивать.
 */
export function makeStore(db) {
    const one = db.prepare('SELECT * FROM catalog WHERE source = ? AND id = ?')
    const memo = new Map()
    const where = ({ q = '', genre = '', lang = '', author = '' }) => {
        const cond = [], args = []
        const langs = [lang].flat().filter(Boolean)
        if (langs.length) { cond.push(`language IN (${langs.map(() => '?')})`); args.push(...langs) }
        if (genre) { cond.push("genres LIKE ?"); args.push(`% ${genre} %`) }
        if (author) { cond.push('search LIKE ?'); args.push(`%|% ${fold(author).split(' ').at(-1)} %`) }
        for (const w of fold(q).split(' ').filter(Boolean).slice(0, 8)) { cond.push('search LIKE ?'); args.push(`% ${w}%`) }
        return { sql: cond.length ? `WHERE ${cond.join(' AND ')}` : '', args }
    }
    return {
        get: (source, id) => { const r = one.get(source, id); return r ? card(r) : null },
        has: source => !!db.prepare('SELECT 1 FROM catalog WHERE source = ? LIMIT 1').get(source),
        languages: () => db.prepare('SELECT language, count(*) n FROM catalog GROUP BY language HAVING n >= 20 ORDER BY n DESC').all().map(r => r.language),
        search({ page = 1, ...f }) {
            const { sql, args } = where(f), q = fold(f.q ?? '')
            // Сначала точное название, потом начинающиеся с запроса, потом по популярности.
            const rows = db.prepare(`SELECT * FROM catalog ${sql}
                ORDER BY CASE WHEN ? = '' THEN 0 WHEN search LIKE ? THEN 0 WHEN search LIKE ? THEN 1 ELSE 2 END, popularity DESC, id
                LIMIT ? OFFSET ?`).all(...args, q, ` ${q} | %`, ` ${q} %`, PAGE + 1, (page - 1) * PAGE)
            return { books: rows.slice(0, PAGE).map(card), next: rows.length > PAGE }
        },
        /** Подборки меняются раз в сутки, поэтому несколько минут отдаём их из памяти. */
        popular({ limit = 60, ...f }) {
            const key = JSON.stringify([f, limit]), hit = memo.get(key)
            if (hit && Date.now() - hit.at < 300_000) return hit.list
            const { sql, args } = where(f)
            const list = db.prepare(`SELECT * FROM catalog ${sql} ORDER BY popularity DESC, id LIMIT ?`).all(...args, limit).map(card)
            if (memo.size > 500) memo.clear()
            if (list.length) memo.set(key, { at: Date.now(), list })
            return list
        },
    }
}
