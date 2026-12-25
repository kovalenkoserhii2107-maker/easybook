import { useLayoutEffect, useState } from 'preact/hooks'

export class ApiError extends Error {
    constructor(message, status) { super(message); this.status = status }
}

export async function api(path, { method = 'GET', body, raw, headers = {}, keepalive, signal } = {}) {
    let res
    try {
        res = await fetch(`/api${path}`, {
            method, keepalive, signal,
            headers: { ...(raw ? { 'content-type': 'application/octet-stream' } : body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
            body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined),
        })
    } catch (e) {
        if (e.name === 'AbortError') throw e
        throw new ApiError('Нет связи с сервером. Проверьте интернет.', 0)
    }
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
        if (res.status === 401 && !path.startsWith('/auth/')) setState({ user: null })
        throw new ApiError(data.error ?? 'Что-то пошло не так. Попробуйте ещё раз.', res.status)
    }
    return data
}

/** Загрузка с процентами: fetch их не умеет. */
export const upload = (file, onProgress) => new Promise((resolve, reject) => {
    const x = new XMLHttpRequest()
    x.open('POST', '/api/books')
    x.setRequestHeader('content-type', 'application/octet-stream')
    x.setRequestHeader('x-filename', encodeURIComponent(file.name))
    x.upload.onprogress = e => e.lengthComputable && onProgress(e.loaded / e.total)
    x.onerror = () => reject(new ApiError('Связь прервалась. Загрузите файл ещё раз.', 0))
    x.onload = () => {
        let data = {}
        try { data = JSON.parse(x.responseText) } catch { /* не json */ }
        x.status < 300 ? resolve(data) : reject(new ApiError(data.error ?? 'Файл не загрузился.', x.status))
    }
    x.send(file)
})

const read = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback } catch { return fallback } }
const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* нет места */ } }
export const store = { read, write }

// Общее состояние приложения
let state = { user: undefined, signup: 'closed', books: read('shelf', null), genres: read('genres', []), offline: false, uploads: [], toasts: [] }
const listeners = new Set()
export const getState = () => state
export function setState(patch) {
    state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) }
    if (state.books) write('shelf', state.books)
    listeners.forEach(l => l())
}
export function useApp() {
    const [, tick] = useState(0)
    const seen = state
    useLayoutEffect(() => {
        const l = () => tick(n => n + 1)
        listeners.add(l)
        // Состояние могло измениться между отрисовкой и подпиской.
        if (seen !== state) l()
        return () => listeners.delete(l)
    }, [])
    return state
}

let toastId = 0
export function toast(text, action) {
    const id = ++toastId
    setState(s => ({ toasts: [...s.toasts.slice(-2), { id, text, action }] }))
    setTimeout(() => dismiss(id), action ? 12_000 : 5000)
    return id
}
export function dismiss(id) {
    setState(s => ({ toasts: s.toasts.map(t => t.id === id ? { ...t, leaving: true } : t) }))
    setTimeout(() => setState(s => ({ toasts: s.toasts.filter(t => t.id !== id) })), 220)
}

// Прогресс чтения: сначала сохраняем у себя, потом отправляем. Без сети он ждёт в очереди.
const pending = () => read('pending', {})
export const localProgress = id => pending()[id] ?? null
const withPending = b => {
    const p = pending()[b.id]
    return p && p.at > (b.progressAt ?? 0) ? { ...b, progress: p.fraction, position: p.position, progressAt: p.at } : b
}
export function mergeBook(book) {
    setState(s => ({ books: (s.books ?? []).some(b => b.id === book.id) ? s.books.map(b => b.id === book.id ? withPending(book) : b) : [withPending(book), ...(s.books ?? [])] }))
}
let timer
export function saveProgress(id, position, fraction) {
    write('pending', { ...pending(), [id]: { position, fraction, at: Date.now() } })
    const b = state.books?.find(x => x.id === id)
    if (b) setState({ books: state.books.map(x => x.id === id ? { ...x, progress: fraction, position, progressAt: Date.now() } : x) })
    clearTimeout(timer)
    timer = setTimeout(flushProgress, 1500)
}
export async function flushProgress(leaving = false) {
    clearTimeout(timer)
    for (const [id, p] of Object.entries(pending())) {
        try {
            const { book } = await api(`/books/${id}/progress`, { method: 'PUT', body: { position: p.position, fraction: p.fraction, age: Date.now() - p.at }, keepalive: leaving === true })
            const now = pending()
            if (now[id]?.at === p.at) { delete now[id]; write('pending', now) }
            mergeBook(book)
        } catch (e) {
            if (e.status === 404 || e.status === 400) { const now = pending(); delete now[id]; write('pending', now) } else return
        }
    }
}

export async function loadShelf() {
    try {
        const { books } = await api('/books')
        setState({ books: books.map(withPending), offline: false })
    } catch (e) {
        if (e.status === 0) setState({ offline: true, books: state.books ?? [] })
        else throw e
    }
}
export async function boot() {
    try {
        const { user, signup, empty } = await api('/auth/me')
        if (user && read('login', null) && read('login', null) !== user.login) await forget()
        setState({ user, signup, empty, offline: false })
        if (user) {
            write('login', user.login)
            api('/genres').then(({ genres }) => { write('genres', genres); setState({ genres }) }).catch(() => {})
            await flushProgress()
            await loadShelf()
        }
    } catch {
        // Без сети пускаем к сохранённой полке, если на этом устройстве уже входили.
        const login = read('login', null)
        setState({ user: login ? { login } : null, offline: true })
    }
}
export async function forget() {
    for (const k of ['shelf', 'pending', 'login', 'marks']) localStorage.removeItem(k)
    state = { ...state, books: null }
    await globalThis.caches?.delete('books-v1')
}
