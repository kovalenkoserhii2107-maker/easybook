import fs from 'node:fs/promises'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { config } from '../config.js'
import { request } from '../net.js'
import { genreById } from '../genres.js'
import { makeGutenberg } from './gutenberg.js'
import { taste, pick } from './recommend.js'

export function catalogRoutes(app, { cachedJson, books }) {
    const providers = [makeGutenberg(cachedJson)]
    const byId = new Map(providers.map(p => [p.id, p]))

    const present = (user, list) => {
        const mine = new Map(books.list(user.id).filter(b => b.source).map(b => [`${b.source}:${b.sourceId}`, b.id]))
        return list.map(({ authorsRaw, readable, ...c }) => ({ ...c, sourceName: byId.get(c.source).name, shelfId: mine.get(`${c.source}:${c.id}`) ?? null }))
    }
    const settle = async jobs => {
        const r = await Promise.allSettled(jobs)
        r.forEach(x => { if (x.status === 'rejected') app.log.warn(x.reason) })
        return { ok: r.flatMap(x => x.status === 'fulfilled' ? [x.value] : []), failed: r.length > 0 && r.every(x => x.status === 'rejected') }
    }
    const offline = reply => reply.code(502).send({ error: 'Библиотеки сейчас не отвечают. Попробуйте через пару минут.' })

    app.get('/api/catalog/search', async (req, reply) => {
        const { q = '', genre = '', lang = '', page = '1' } = req.query
        const params = { q: q.trim().slice(0, 200), genre, lang: /^[a-z]{2}$/.test(lang) ? lang : '', page: Math.max(1, Number(page) || 1) }
        const { ok, failed } = await settle(providers.map(async p => p.search(params)))
        if (failed) return offline(reply)
        return { books: present(req.user, ok.flatMap(r => r.books)), next: ok.some(r => r.next) }
    })

    app.get('/api/catalog/home', async (req, reply) => {
        const lang = /^[a-z]{2}$/.test(req.query.lang ?? '') ? req.query.lang : ''
        const shelf = books.list(req.user.id)
        const t = taste(shelf)
        const g = byId.get('gutenberg')
        const { ok, failed } = await settle([
            g.popular({ lang }).then(r => ({ id: 'popular', title: 'Самые читаемые сейчас', books: r.books })),
            ...(shelf.length ? [recommend(shelf, t, lang).then(list => ({ id: 'foryou', title: 'Похоже на вашу полку', books: list }))] : []),
            ...['detective', 'scifi', 'adventure'].map(id => g.popular({ genre: id, lang }).then(r => ({ id, genre: id, title: genreById(id).name, books: r.books }))),
        ])
        if (failed) return offline(reply)
        const order = ['foryou', 'popular']
        return {
            sections: ok.filter(s => s.books.length).sort((a, b) => (order.indexOf(a.id) + 1 || 9) - (order.indexOf(b.id) + 1 || 9))
                .map(s => ({ ...s, books: present(req.user, s.books.slice(0, 20)) })),
        }
    })
    async function recommend(shelf, t, lang) {
        const g = byId.get('gutenberg')
        const { ok, failed } = await settle([
            ...t.genres.slice(0, 3).map(genre => g.popular({ genre, lang })),
            ...t.authors.slice(0, 2).map(a => g.byAuthor(a)),
        ])
        if (failed) throw new Error('Рекомендации недоступны')
        return pick(ok.flatMap(r => r.books).filter(b => !lang || b.language === lang), shelf, t)
    }

    app.post('/api/catalog/add', async (req, reply) => {
        const { source, id } = req.body ?? {}
        const p = byId.get(source)
        if (!p) return reply.code(400).send({ error: 'Неизвестная библиотека.' })
        const have = books.bySource(req.user.id, source, id)
        if (have && have.status !== 'error') return { book: have }
        const card = await p.details(String(id)).catch(() => null)
        if (!card) return offline(reply)
        const f = p.file(String(id), card)
        const opts = { timeout: 90_000, maxBytes: 200 * 1024 * 1024 }
        let data
        try {
            data = (await request(f.url, opts).catch(e => f.fallback ? request(f.fallback, opts) : Promise.reject(e))).data
        } catch (e) {
            req.log.warn(e)
            return reply.code(502).send({ error: `${p.name} не отдала файл книги. Попробуйте ещё раз.` })
        }
        const tmp = path.join(config.dataDir, 'tmp', randomUUID())
        await fs.writeFile(tmp, data)
        const { book } = await books.add(req.user, tmp, {
            filename: f.name, size: data.length, sha: createHash('sha256').update(data).digest('hex'),
            meta: { title: card.title, author: card.author, language: card.language, description: card.description, genres: card.genres, source, sourceId: String(id) },
        })
        return reply.code(201).send({ book })
    })
}
