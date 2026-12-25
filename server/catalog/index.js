import fs from 'node:fs/promises'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { Worker } from 'node:worker_threads'
import { config } from '../config.js'
import { request } from '../net.js'
import { genreById } from '../genres.js'
import { gutenberg } from './gutenberg.js'
import { wikisource } from './wikisource.js'
import { makeStore } from './store.js'
import { interleave, taste, pick, variety } from './recommend.js'

const providers = new Map([gutenberg, wikisource].map(p => [p.id, p]))
const RAILS = ['scifi', 'detective', 'adventure', 'history', 'tales', 'romance']
const POPULAR = { ru: 'Самые читаемые на русском', uk: 'Самые читаемые на украинском', en: 'Самые читаемые на английском' }
const DEFAULT_LANGS = Object.keys(POPULAR)

/** Каталог обновляется при запуске и затем каждые сутки. */
export function keepCatalogFresh(app) {
    const run = start => new Worker(new URL('./refresh.js', import.meta.url), { workerData: { dataDir: config.dataDir, start } })
        .on('message', m => app.log.warn(`Каталог не обновился. ${m}`)).on('error', e => app.log.error(e)).unref()
    run(true)
    const timer = setInterval(run, 24 * 3600_000, false)
    timer.unref()
    app.addHook('onClose', () => clearInterval(timer))
}

export function catalogRoutes(app, { db, books }) {
    const store = makeStore(db)
    const cached = db.prepare('SELECT value FROM cache WHERE key = ?')
    const remember = db.prepare('INSERT OR REPLACE INTO cache VALUES (?, ?, ?)')

    const present = (user, list) => {
        const mine = new Map(books.list(user.id).filter(b => b.source).map(b => [`${b.source}:${b.sourceId}`, b.id]))
        return list.map(({ popularity, ...c }) => {
            const p = providers.get(c.source)
            return { ...c, cover: p.cover(c.id), sourceName: p.name, page: p.page(c.id), shelfId: mine.get(`${c.source}:${c.id}`) ?? null }
        })
    }
    const langOf = req => /^[a-z]{2,3}$/.test(req.query.lang ?? '') ? req.query.lang : ''
    const loading = () => !store.has('gutenberg')
    const describe = async (p, id) => {
        const key = `about:${p.id}:${id}`, hit = cached.get(key)
        if (hit) return hit.value
        const text = await p.description(id, request)
        remember.run(key, text, Date.now())
        return text
    }

    app.get('/api/catalog/search', req => {
        const { q = '', genre = '', page = '1' } = req.query
        const r = store.search({ q: q.slice(0, 200), genre: genreById(genre)?.id ?? '', lang: langOf(req), page: Math.min(500, Math.max(1, Number.parseInt(page) || 1)) })
        return { books: present(req.user, r.books), next: r.next, loading: loading() }
    })

    app.get('/api/catalog/home', req => {
        const only = langOf(req), langs = only ? [only] : DEFAULT_LANGS
        const shelf = books.list(req.user.id)
        const t = taste(shelf)
        const sections = []
        // Языки полки — первыми.
        const order = [...langs].sort((a, b) => t.langShare(b) - t.langShare(a))
        if (shelf.length) {
            const read = only ? langs : t.langs.filter(l => DEFAULT_LANGS.includes(l))
            const lang = read.length ? read : langs
            const near = [
                ...t.genres.slice(0, 4).flatMap(genre => lang.flatMap(l => store.popular({ genre, lang: l }))),
                ...t.authors.slice(0, 5).flatMap(author => store.popular({ author, lang, limit: 10 })),
            ]
            sections.push({ id: 'foryou', title: 'Похоже на вашу полку', books: pick(near, shelf, t) })
        }
        for (const l of order) sections.push({ id: `popular-${l}`, title: only ? 'Самые читаемые' : POPULAR[l], books: variety(store.popular({ lang: l })) })
        for (const id of RAILS) sections.push({ id, genre: id, title: genreById(id).name, books: variety(interleave(order.map(l => variety(store.popular({ genre: id, lang: l }))))) })
        if (langs.includes('en')) sections.splice(-3, 0, { id: 'bestseller', title: 'Бестселлеры США 1895–1923 годов', books: variety(store.popular({ genre: 'bestseller', lang: 'en' })) })
        return { sections: sections.filter(s => s.books.length > 2).map(s => ({ ...s, books: present(req.user, s.books) })), languages: store.languages(), loading: loading() }
    })

    app.get('/api/catalog/about', async (req, reply) => {
        const p = providers.get(req.query.source), id = String(req.query.id ?? '')
        if (!p || !store.get(p.id, id)) return reply.code(404).send({ error: 'Этой книги нет в каталоге.' })
        return { description: await describe(p, id).catch(() => '') }
    })

    app.post('/api/catalog/add', async (req, reply) => {
        const { source, id } = req.body ?? {}
        const p = providers.get(source), card = p && store.get(p.id, String(id))
        if (!card) return reply.code(404).send({ error: 'Этой книги нет в каталоге.' })
        const have = books.bySource(req.user.id, p.id, card.id)
        if (have && have.status !== 'error') return { book: have }
        const f = p.files(card.id)
        let data
        for (const url of f.urls) {
            try {
                data = (await request(url, { timeout: 90_000, maxBytes: 200 * 1024 * 1024 })).data
                if (f.prepare) data = f.prepare(data)
                if (data) break
            } catch (e) { req.log.warn(e) }
        }
        if (!data) return reply.code(502).send({ error: `${p.name} не отдала файл книги. Попробуйте ещё раз чуть позже.` })
        const description = await describe(p, card.id).catch(() => '')
        const tmp = path.join(config.dataDir, 'tmp', randomUUID())
        await fs.writeFile(tmp, data)
        const { book } = await books.add(req.user, tmp, {
            filename: f.name, size: data.length, sha: createHash('sha256').update(data).digest('hex'),
            meta: { title: card.title, author: card.author, language: card.language, description, genres: card.genres, source: p.id, sourceId: card.id },
        })
        return reply.code(201).send({ book })
    })
}
