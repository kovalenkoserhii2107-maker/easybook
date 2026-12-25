import { config } from './config.js'

// Сервер ходит только к этим сайтам, куда бы ни указывала ссылка.
const HOSTS = [
    'www.gutenberg.org', 'gutenberg.org', 'aleph.gutenberg.org',
    'openlibrary.org', 'covers.openlibrary.org', 'archive.org',
    'www.googleapis.com', 'books.google.com', 'books.googleusercontent.com',
    'ws-export.wmcloud.org', 'upload.wikimedia.org', 'commons.wikimedia.org',
]
export const allowed = url => {
    const u = new URL(url)
    return u.protocol === 'https:' && (HOSTS.includes(u.hostname)
        || /^[a-z-]{2,12}\.wikisource\.org$/.test(u.hostname) || /(^|\.)archive\.org$/.test(u.hostname))
}

const UA = 'Easybook/1.0 (self-hosted personal e-book reader)'

export async function request(url, { timeout = 15_000, maxBytes = 20 * 1024 * 1024, headers = {} } = {}) {
    if (config.offline) throw new Error('Работа без сети: OFFLINE=1')
    const signal = AbortSignal.timeout(timeout)
    let current = url
    for (let hop = 0; hop < 6; hop++) {
        if (!allowed(current)) throw new Error(`Адрес не из списка разрешённых: ${new URL(current).hostname}`)
        const res = await fetch(current, { redirect: 'manual', signal, headers: { 'user-agent': UA, ...headers } })
        if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
            await res.body?.cancel()
            current = new URL(res.headers.get('location'), current).href.replace(/^http:/, 'https:')
            continue
        }
        if (!res.ok) {
            await res.body?.cancel()
            throw Object.assign(new Error(`${new URL(current).hostname} ответил ${res.status}`), { status: res.status })
        }
        const chunks = []
        let size = 0
        for await (const chunk of res.body) {
            size += chunk.length
            if (size > maxBytes) throw new Error('Ответ слишком большой')
            chunks.push(chunk)
        }
        return { data: Buffer.concat(chunks), type: res.headers.get('content-type') ?? '', url: current }
    }
    throw new Error('Слишком много перенаправлений')
}

/** JSON с кешем: свежий отдаём сразу, при сбое сети — последний удачный. */
export function makeCachedJson(db) {
    const get = db.prepare('SELECT value, at FROM cache WHERE key = ?')
    const put = db.prepare('INSERT INTO cache VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, at = excluded.at')
    const purge = db.prepare('DELETE FROM cache WHERE at < ?')
    purge.run(Date.now() - 60 * 24 * 3600_000)
    const inflight = new Map()
    return async (url, { ttl = 24 * 3600_000, timeout = 20_000 } = {}) => {
        const hit = get.get(url)
        if (hit && Date.now() - hit.at < ttl) return JSON.parse(hit.value)
        if (!inflight.has(url)) inflight.set(url, (async () => {
            const { data } = await request(url, { timeout, headers: { accept: 'application/json' } })
            const json = JSON.parse(data.toString('utf8'))
            put.run(url, JSON.stringify(json), Date.now())
            return json
        })().finally(() => inflight.delete(url)))
        try {
            return await inflight.get(url)
        } catch (e) {
            if (hit) return JSON.parse(hit.value)
            throw e
        }
    }
}
