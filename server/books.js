import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import os from 'node:os'
import { Worker } from 'node:worker_threads'
import { config } from './config.js'
import { cleanGenres, mapSubjects } from './genres.js'
import { allowed, request } from './net.js'
import { lookupBook } from './lookup.js'
import { normalizeCover } from './convert/index.js'

const TYPES = { epub: 'application/epub+zip', pdf: 'application/pdf', cbz: 'application/vnd.comicbook+zip' }

const TOO_BIG = 'Книга слишком большая для этого сервера: не хватило памяти.'
// Память под разбор книги — по размеру сервера, чтобы отказал разбор, а не весь сервер.
const heapMb = Math.round(Math.min(1536, Math.max(256, Math.min(os.totalmem(), process.constrainedMemory() || Infinity) / 1048576 * 0.75)))

export function makeBooks(db, cachedJson, log) {
    const dirOf = id => path.join(config.dataDir, 'books', id)
    const q = {
        list: db.prepare('SELECT * FROM books WHERE user_id = ? ORDER BY added_at DESC'),
        get: db.prepare('SELECT * FROM books WHERE id = ? AND user_id = ?'),
        any: db.prepare('SELECT * FROM books WHERE id = ?'),
        bySha: db.prepare('SELECT * FROM books WHERE user_id = ? AND sha = ?'),
        bySource: db.prepare('SELECT * FROM books WHERE user_id = ? AND source = ? AND source_id = ?'),
        pending: db.prepare("SELECT id FROM books WHERE status = 'processing' ORDER BY added_at"),
        insert: db.prepare('INSERT INTO books (id, user_id, sha, title, author, language, description, genres, format, size, original_file, source, source_id, added_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)'),
        attempt: db.prepare('UPDATE books SET attempts = attempts + 1 WHERE id = ?'),
        done: db.prepare("UPDATE books SET status = 'ready', attempts = 0, error = NULL, note = ?, title = ?, author = ?, language = ?, description = ?, genres = ?, format = ?, flow_file = ?, pages_file = ?, cover_file = ?, cover_ratio = ?, cover_rev = cover_rev + 1 WHERE id = ?"),
        failed: db.prepare("UPDATE books SET status = 'error', attempts = 0, error = ? WHERE id = ?"),
        cover: db.prepare('UPDATE books SET cover_file = ?, cover_ratio = ?, cover_rev = cover_rev + 1 WHERE id = ?'),
        info: db.prepare('UPDATE books SET title = ?, author = ?, genres = ?, description = ?, finished_at = ? WHERE id = ?'),
        progress: db.prepare('UPDATE books SET progress = ?, position = ?, progress_at = ?, finished_at = ? WHERE id = ? AND (progress_at IS NULL OR progress_at < ?)'),
        remove: db.prepare('DELETE FROM books WHERE id = ?'),
        marks: db.prepare('SELECT id, position, fraction, label, excerpt, created_at FROM bookmarks WHERE book_id = ? ORDER BY fraction'),
        addMark: db.prepare('INSERT OR IGNORE INTO bookmarks VALUES (?, ?, ?, ?, ?, ?, ?)'),
        dropMark: db.prepare('DELETE FROM bookmarks WHERE id = ? AND book_id = ?'),
    }

    const view = b => ({
        id: b.id, status: b.status, error: b.error, note: b.note, title: b.title, author: b.author,
        language: b.language, description: b.description, genres: JSON.parse(b.genres), format: b.format, size: b.size,
        modes: [b.flow_file && 'flow', b.pages_file && 'pages'].filter(Boolean),
        files: { flow: b.flow_file && path.extname(b.flow_file).slice(1), pages: b.pages_file && path.extname(b.pages_file).slice(1) },
        cover: b.cover_file ? `/api/books/${b.id}/cover?v=${b.cover_rev}` : null, coverRatio: b.cover_ratio,
        source: b.source, sourceId: b.source_id, addedAt: b.added_at,
        progress: b.progress, position: b.position ? JSON.parse(b.position) : null, progressAt: b.progress_at, finishedAt: b.finished_at,
    })

    // Очередь обработки: по одной книге за раз, в отдельном потоке.
    const queue = q.pending.all().map(r => r.id)
    let busy = false
    const convert = (book, dir) => new Promise((resolve, reject) => {
        const file = path.join(dir, book.original_file)
        const worker = new Worker(new URL('./convert/worker.js', import.meta.url), {
            workerData: { file, filename: book.title_hint, outDir: dir }, resourceLimits: { maxOldGenerationSizeMb: heapMb },
        })
        const timer = setTimeout(() => { worker.terminate(); reject(new Error('Книга обрабатывалась дольше десяти минут, пришлось остановиться.')) }, 600_000)
        worker.once('message', m => { clearTimeout(timer); m.ok ? resolve(m.ok) : reject(new Error(m.error)) })
        worker.once('error', e => { clearTimeout(timer); log.error(e); reject(new Error(TOO_BIG)) })
        worker.once('exit', () => { clearTimeout(timer); reject(new Error('Обработка книги прервалась.')) })
    })
    async function process1(id) {
        const book = q.any.get(id)
        if (!book) return
        // Сервер дважды упал на этой книге — третий раз не пробуем, иначе он падал бы по кругу.
        if (book.attempts >= 2) return q.failed.run(TOO_BIG, id)
        q.attempt.run(id)
        const dir = dirOf(id)
        try {
            const hint = await fs.readFile(path.join(dir, 'name.txt'), 'utf8').catch(() => book.original_file)
            const r = await convert({ ...book, title_hint: hint }, dir)
            // У книг из каталога название и жанр уже точные, не затираем их.
            const fromCatalog = !!book.source
            const meta = {
                title: fromCatalog ? book.title : r.title, author: (fromCatalog && book.author) || r.author,
                description: book.description || r.description, genres: JSON.parse(book.genres),
            }
            if (!meta.genres.length) meta.genres = mapSubjects(r.subjects)
            let { coverFile, coverRatio } = r
            if (!coverFile || r.weakCover || !meta.genres.length) {
                const found = await lookupBook(cachedJson, meta).catch(() => null)
                if (found) {
                    if (!meta.genres.length) meta.genres = found.genres
                    meta.description ||= found.description
                    if (!coverFile || r.weakCover) for (const url of found.best) {
                        const c = await download(url, dir).catch(() => null)
                        if (!c) continue
                        ;({ file: coverFile, ratio: coverRatio } = c)
                        break
                    }
                }
            }
            if (!q.any.get(id)) return fs.rm(dir, { recursive: true, force: true })
            q.done.run(r.note, meta.title, meta.author, book.language || r.language, meta.description.slice(0, 5000),
                JSON.stringify(cleanGenres(meta.genres)), r.format, r.flowFile, r.pagesFile, coverFile, coverRatio, id)
        } catch (e) {
            q.failed.run(e.message, id)
        }
    }
    async function pump() {
        if (busy) return
        busy = true
        while (queue.length) await process1(queue.shift()).catch(e => log.error(e))
        busy = false
    }
    pump()

    async function saveCover(data, dir) {
        const c = await normalizeCover(data)
        if (!c) return null
        await fs.writeFile(path.join(dir, 'cover.jpg'), c.data)
        return { file: 'cover.jpg', ratio: c.ratio }
    }
    const download = async (url, dir) => saveCover((await request(url)).data, dir)

    /** Кладёт файл из tmp на полку. Возвращает { book, duplicate }. */
    async function add(user, tmpFile, { filename, sha, size, meta = {} }) {
        const existing = q.bySha.get(user.id, sha)
        if (existing) {
            await fs.rm(tmpFile, { force: true })
            // Повторная загрузка — способ перезапустить обработку после ошибки.
            if (existing.status === 'error') {
                db.prepare("UPDATE books SET status = 'processing', error = NULL WHERE id = ?").run(existing.id)
                queue.push(existing.id)
                pump()
                return { book: view(q.any.get(existing.id)), duplicate: false }
            }
            return { book: view(existing), duplicate: true }
        }
        const id = randomUUID()
        const dir = dirOf(id)
        await fs.mkdir(dir, { recursive: true })
        const ext = /\.([a-z0-9]{1,8})$/i.exec(filename)?.[1].toLowerCase() ?? 'bin'
        const original = `original.${ext}`
        await fs.rename(tmpFile, path.join(dir, original))
        await fs.writeFile(path.join(dir, 'name.txt'), filename)
        q.insert.run(id, user.id, sha, meta.title || filename.replace(/\.[^.]+$/, ''), meta.author ?? '', meta.language ?? '', meta.description ?? '',
            JSON.stringify(cleanGenres(meta.genres ?? [])), ext, size, original, meta.source ?? null, meta.sourceId ?? null, Date.now())
        queue.push(id)
        pump()
        return { book: view(q.any.get(id)), duplicate: false }
    }
    async function receive(stream) {
        const tmp = path.join(config.dataDir, 'tmp', randomUUID())
        const hash = createHash('sha256')
        let size = 0
        const meter = new Transform({
            transform(chunk, _, cb) {
                size += chunk.length
                if (size > config.maxUploadBytes) return cb(Object.assign(new Error(`Файл больше ${Math.round(config.maxUploadBytes / 1048576)} МБ.`), { statusCode: 413 }))
                hash.update(chunk)
                cb(null, chunk)
            },
        })
        try {
            await pipeline(stream, meter, createWriteStream(tmp))
        } catch (e) {
            await fs.rm(tmp, { force: true })
            throw e
        }
        return { tmp, size, sha: hash.digest('hex') }
    }

    function routes(app) {
        app.addContentTypeParser('application/octet-stream', (req, payload, done) => done(null, payload))
        const own = (req, reply) => {
            const b = q.get.get(req.params.id, req.user.id)
            if (!b) reply.code(404).send({ error: 'Этой книги нет на вашей полке.' })
            return b
        }

        app.get('/api/books', req => ({ books: q.list.all(req.user.id).map(view) }))
        app.post('/api/books', { bodyLimit: config.maxUploadBytes + 1 }, async (req, reply) => {
            if (typeof req.body?.pipe !== 'function') return reply.code(400).send({ error: 'Файл не передан.' })
            let filename = 'book'
            try { filename = path.basename(decodeURIComponent(String(req.headers['x-filename'] ?? ''))).slice(0, 240) || 'book' } catch { /* имя не важно */ }
            const { tmp, size, sha } = await receive(req.body)
            const r = await add(req.user, tmp, { filename, sha, size })
            return reply.code(r.duplicate ? 200 : 201).send(r)
        })
        app.get('/api/books/:id', (req, reply) => {
            const b = own(req, reply)
            return b && { book: view(b), bookmarks: marks(b.id) }
        })
        app.patch('/api/books/:id', (req, reply) => {
            const b = own(req, reply)
            if (!b) return
            const body = req.body ?? {}
            const str = (v, old, max) => typeof v === 'string' ? v.trim().slice(0, max) : old
            const finished = body.finished === true ? b.finished_at ?? Date.now() : body.finished === false ? null : b.finished_at
            q.info.run(str(body.title, b.title, 300) || b.title, str(body.author, b.author, 300),
                Array.isArray(body.genres) ? JSON.stringify(cleanGenres(body.genres)) : b.genres,
                str(body.description, b.description, 5000), finished, b.id)
            return { book: view(q.any.get(b.id)) }
        })
        app.delete('/api/books/:id', async (req, reply) => {
            const b = own(req, reply)
            if (!b) return reply
            q.remove.run(b.id)
            await fs.rm(dirOf(b.id), { recursive: true, force: true })
            return { ok: true }
        })

        app.put('/api/books/:id/progress', (req, reply) => {
            const b = own(req, reply)
            if (!b) return
            const { position, fraction, age } = req.body ?? {}
            if (!position || !['flow', 'pages'].includes(position.mode) || typeof fraction !== 'number' || !(fraction >= 0 && fraction <= 1) || JSON.stringify(position).length > 4000)
                return reply.code(400).send({ error: 'Место в книге передано неверно.' })
            // Побеждает последнее чтение. Клиент шлёт «сколько назад это было», а не время:
            // часы на устройствах расходятся, и отстающий телефон иначе терял бы прогресс.
            const when = Date.now() - Math.max(0, Number(age) || 0)
            q.progress.run(fraction, JSON.stringify(position), when, b.finished_at ?? (fraction >= 0.985 ? Date.now() : null), b.id, when)
            return { book: view(q.any.get(b.id)) }
        })
        const marks = id => q.marks.all(id).map(m => ({ id: m.id, position: JSON.parse(m.position), fraction: m.fraction, label: m.label, excerpt: m.excerpt, createdAt: m.created_at }))
        app.post('/api/books/:id/bookmarks', (req, reply) => {
            const b = own(req, reply)
            if (!b) return
            const m = req.body ?? {}
            if (!/^[\w-]{8,64}$/.test(m.id ?? '') || !m.position || typeof m.fraction !== 'number') return reply.code(400).send({ error: 'Закладка передана неверно.' })
            q.addMark.run(m.id, b.id, JSON.stringify(m.position).slice(0, 4000), m.fraction, String(m.label ?? '').slice(0, 200), String(m.excerpt ?? '').slice(0, 300), Date.now())
            return { bookmarks: marks(b.id) }
        })
        app.delete('/api/books/:id/bookmarks/:mark', (req, reply) => {
            const b = own(req, reply)
            if (!b) return
            q.dropMark.run(req.params.mark, b.id)
            return { bookmarks: marks(b.id) }
        })

        const send = async (req, reply, file, type, name) => {
            const { size } = await fs.stat(file)
            reply.header('x-content-type-options', 'nosniff').header('content-type', type).header('content-length', size)
                .header('cache-control', 'private, max-age=31536000, immutable')
            if (name) reply.header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`)
            return reply.send(createReadStream(file))
        }
        app.get('/api/books/:id/cover', (req, reply) => {
            const b = own(req, reply)
            if (!b) return
            if (!b.cover_file) return reply.code(404).send({ error: 'Обложки нет.' })
            return send(req, reply, path.join(dirOf(b.id), b.cover_file), 'image/jpeg')
        })
        app.get('/api/books/:id/file/:kind', (req, reply) => {
            const b = own(req, reply)
            if (!b) return
            const file = { flow: b.flow_file, pages: b.pages_file, original: b.original_file }[req.params.kind]
            if (!file) return reply.code(404).send({ error: 'Такого файла нет.' })
            const ext = path.extname(file).slice(1)
            const name = req.params.kind === 'original' ? `${b.title}.${ext}`.replace(/[/\\]/g, '-') : `book.${ext}`
            return send(req, reply, path.join(dirOf(b.id), file), TYPES[ext] ?? 'application/octet-stream', name)
        })

        app.get('/api/books/:id/covers', async (req, reply) => {
            const b = own(req, reply)
            if (!b) return reply
            const r = await lookupBook(cachedJson, b)
            if (r.offline) return reply.code(502).send({ error: 'Каталоги обложек не отвечают. Попробуйте позже или загрузите свою картинку.' })
            const seen = new Set()
            return { covers: r.covers.filter(c => !seen.has(c.cover) && seen.add(c.cover)).slice(0, 12).map(({ cover, thumb, title, source }) => ({ url: cover, thumb, title, source })) }
        })
        app.put('/api/books/:id/cover', { bodyLimit: 20 * 1024 * 1024 }, async (req, reply) => {
            const b = own(req, reply)
            if (!b) return reply
            let c = null
            if (typeof req.body?.pipe === 'function') {
                const { tmp } = await receive(req.body)
                c = await saveCover(await fs.readFile(tmp), dirOf(b.id))
                await fs.rm(tmp, { force: true })
            } else {
                const url = String(req.body?.url ?? '')
                if (!URL.canParse(url) || !allowed(url)) return reply.code(400).send({ error: 'Обложку можно взять только из Open Library или Google Books.' })
                c = await download(url, dirOf(b.id)).catch(() => null)
            }
            if (!c) return reply.code(422).send({ error: 'Не получилось прочитать эту картинку. Подойдут JPG, PNG и WebP.' })
            q.cover.run(c.file, c.ratio, b.id)
            return { book: view(q.any.get(b.id)) }
        })
    }
    return { routes, add, receive, view, list: id => q.list.all(id).map(view), bySource: (u, s, i) => { const b = q.bySource.get(u, s, String(i)); return b && view(b) } }
}
