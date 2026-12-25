import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import statics from '@fastify/static'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { config } from './config.js'
import { openDb } from './db.js'
import { authRoutes } from './auth.js'
import { makeBooks } from './books.js'
import { makeCachedJson } from './net.js'
import { catalogRoutes, keepCatalogFresh } from './catalog/index.js'
import { GENRES } from './genres.js'

// Книги — чужой HTML, поэтому скрипты разрешены только наши собственные.
const CSP = [
    "default-src 'self'", "script-src 'self' 'wasm-unsafe-eval'", "worker-src 'self' blob:", "style-src 'self' 'unsafe-inline' blob:",
    "img-src 'self' data: blob: https://covers.openlibrary.org https://*.archive.org https://www.gutenberg.org https://books.google.com https://upload.wikimedia.org",
    "font-src 'self' data: blob:", "media-src 'self' blob:", "connect-src 'self' blob:", 'frame-src blob:',
    "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'self'",
].join('; ')

export async function buildApp({ logger = false, catalog = false } = {}) {
    const app = Fastify({ logger, trustProxy: config.trustProxy, bodyLimit: 1024 * 1024 })
    const db = openDb(config.dataDir)
    for (const f of fs.readdirSync(path.join(config.dataDir, 'tmp'))) fs.rmSync(path.join(config.dataDir, 'tmp', f), { force: true, recursive: true })
    const cachedJson = makeCachedJson(db)

    app.addHook('onSend', async (req, reply) => {
        reply.header('content-security-policy', CSP).header('x-content-type-options', 'nosniff').header('referrer-policy', 'no-referrer')
        if (req.url.startsWith('/api/') && !reply.hasHeader('cache-control')) reply.header('cache-control', 'no-store')
    })
    app.setErrorHandler((err, req, reply) => {
        const code = err.statusCode ?? 500
        if (code >= 500) req.log.error(err)
        reply.code(code).send({ error: code >= 500 ? 'На сервере что-то сломалось. Попробуйте ещё раз.' : err.message })
    })
    await app.register(cookie)
    authRoutes(app, db)
    const books = makeBooks(db, cachedJson, app.log)
    books.routes(app)
    app.get('/api/genres', () => ({ genres: GENRES.map(({ id, name }) => ({ id, name })) }))
    catalogRoutes(app, { db, books })
    if (catalog) keepCatalogFresh(app)

    if (fs.existsSync(config.distDir)) {
        await app.register(statics, {
            root: config.distDir, wildcard: false,
            setHeaders: (reply, file) => { reply.header('cache-control', /[\\/]assets[\\/]/.test(file) ? 'public, max-age=31536000, immutable' : 'no-cache') },
        })
    }
    app.setNotFoundHandler((req, reply) => {
        if (req.method === 'GET' && !req.url.startsWith('/api/') && !/\.\w{2,5}$/.test(req.url.split('?')[0]) && fs.existsSync(config.distDir))
            return reply.sendFile('index.html')
        return reply.code(404).send({ error: 'Не найдено.' })
    })
    app.addHook('onClose', () => {
        // Обычная остановка — не падение, попытку книге не засчитываем.
        db.exec("UPDATE books SET attempts = 0 WHERE status = 'processing'")
        db.close()
    })
    return app
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    const app = await buildApp({ logger: { level: process.env.LOG_LEVEL ?? 'warn' }, catalog: true })
    await app.listen({ port: config.port, host: config.host })
    console.log(`Easybook: http://localhost:${config.port}`)
    for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => app.close().then(() => process.exit(0)))
}
