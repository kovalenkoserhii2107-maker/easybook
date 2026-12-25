// Офлайн: оболочка приложения и уже открытые книги остаются доступны без сети.
const SHELL = 'shell-v1', BOOKS = 'books-v1'

self.addEventListener('install', e => {
    e.waitUntil(caches.open(SHELL).then(c => c.addAll(['/', '/icon.svg', '/manifest.webmanifest'])).then(() => self.skipWaiting()))
})
self.addEventListener('activate', e => {
    e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => ![SHELL, BOOKS].includes(k)).map(k => caches.delete(k)))).then(() => self.clients.claim()))
})
const cacheFirst = async (name, req) => {
    const cache = await caches.open(name)
    const hit = await cache.match(req)
    if (hit) return hit
    const res = await fetch(req)
    if (res.ok && res.status === 200) cache.put(req, res.clone()).catch(() => {})
    return res
}
self.addEventListener('fetch', e => {
    const { request } = e
    const url = new URL(request.url)
    if (request.method !== 'GET' || url.origin !== location.origin) return
    if (request.mode === 'navigate') {
        if (url.pathname.startsWith('/api/')) return
        e.respondWith(fetch(request).then(res => {
            if (res.ok) { const copy = res.clone(); caches.open(SHELL).then(c => c.put('/', copy)) }
            return res
        }).catch(() => caches.match('/')))
    } else if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/pdfjs/')) e.respondWith(cacheFirst(SHELL, request))
    else if (/^\/api\/books\/[^/]+\/(cover|file\/(flow|pages))$/.test(url.pathname)) e.respondWith(cacheFirst(BOOKS, request))
})
