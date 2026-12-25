import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'easybook-'))
Object.assign(process.env, { DATA_DIR: dir, INVITE_CODE: 'secret-code', OFFLINE: '1', TRUST_PROXY: '1' })
const { buildApp } = await import('../server/index.js')
let app
before(async () => { app = await buildApp() })
after(async () => { await app.close(); fs.rmSync(dir, { recursive: true, force: true }) })

const call = async (method, url, { cookie, body, headers = {} } = {}) => {
    const r = await app.inject({ method, url, headers: { ...(cookie && { cookie }), ...headers }, ...(body !== undefined && { payload: body }) })
    return { status: r.statusCode, json: r.headers['content-type']?.includes('json') ? r.json() : null, headers: r.headers, cookie: r.cookies[0] && `${r.cookies[0].name}=${r.cookies[0].value}` }
}
const user = async (login, invite) => {
    const r = await call('POST', '/api/auth/register', { body: { login, password: 'long-password', invite } })
    return { ...r }
}
const upload = (cookie, name, text) => call('POST', '/api/books', { cookie, body: Buffer.from(text), headers: { 'content-type': 'application/octet-stream', 'x-filename': encodeURIComponent(name) } })
const ready = async (cookie, id) => {
    for (let i = 0; i < 100; i++) {
        const { json } = await call('GET', `/api/books/${id}`, { cookie })
        if (json.book.status !== 'processing') return json.book
        await new Promise(r => setTimeout(r, 50))
    }
    throw new Error('Книга не обработалась')
}
let anna, boris

test('аккаунты создаются только по коду, даже первый', async () => {
    assert.equal((await user('anna')).status, 403)
    assert.deepEqual((await call('GET', '/api/auth/me')).json, { user: null, signup: 'invite', empty: true })
    const a = await user('anna', 'secret-code')
    assert.equal(a.status, 200)
    assert.match(String(a.headers['set-cookie']), /HttpOnly/i)
    anna = a.cookie
    assert.equal((await user('boris', 'wrong')).status, 403)
    const b = await user('boris', 'secret-code')
    assert.equal(b.status, 200)
    boris = b.cookie
    assert.equal((await call('POST', '/api/auth/login', { body: { login: 'anna', password: 'no-such-pass' } })).status, 401)
    assert.equal((await call('GET', '/api/books')).status, 401)
})

test('книга загружается, обрабатывается, повтор не создаёт вторую', async () => {
    const r = await upload(anna, 'Анна Береговая - Огни.txt', 'Глава 1\n\nСтарый смотритель маяка зажигал огонь.')
    assert.equal(r.status, 201)
    const b = await ready(anna, r.json.book.id)
    assert.equal(b.status, 'ready')
    assert.equal(b.title, 'Огни')
    const again = await upload(anna, 'copy.txt', 'Глава 1\n\nСтарый смотритель маяка зажигал огонь.')
    assert.deepEqual([again.status, again.json.duplicate, again.json.book.id], [200, true, b.id])
    const file = await call('GET', `/api/books/${b.id}/file/flow`, { cookie: anna })
    assert.deepEqual([file.status, file.headers['content-type']], [200, 'application/epub+zip'])
})

test('книга, на которой сервер дважды упал, не роняет его в третий раз', async () => {
    const r = await upload(anna, 'big.txt', 'Очень большая книга, на которой не хватает памяти.')
    await ready(anna, r.json.book.id)
    const { DatabaseSync } = await import('node:sqlite')
    const db = new DatabaseSync(path.join(dir, 'easybook.db'))
    db.prepare("UPDATE books SET status = 'processing', attempts = 2 WHERE id = ?").run(r.json.book.id)
    db.close()
    const next = await buildApp() // так сервер запускается после падения
    const b = await ready(anna, r.json.book.id)
    await next.close()
    assert.equal(b.status, 'error')
    assert.match(b.error, /не хватило памяти/)
    await call('DELETE', `/api/books/${b.id}`, { cookie: anna })
})

test('чужая полка недоступна', async () => {
    const { json } = await call('GET', '/api/books', { cookie: anna }), id = json.books[0].id
    assert.equal((await call('GET', '/api/books', { cookie: boris })).json.books.length, 0)
    for (const [m, u] of [['GET', ''], ['DELETE', ''], ['GET', '/file/original'], ['GET', '/cover']]) assert.equal((await call(m, `/api/books/${id}${u}`, { cookie: boris })).status, 404, m + u)
})

test('побеждает последнее чтение, даже если пришло раньше', async () => {
    const { json } = await call('GET', '/api/books', { cookie: anna }), url = `/api/books/${json.books[0].id}/progress`
    const put = (fraction, age) => call('PUT', url, { cookie: anna, body: { position: { mode: 'flow', cfi: `epubcfi(/6/${fraction})` }, fraction, age } })
    assert.equal((await put(0.5, 1000)).json.book.progress, 0.5)
    assert.equal((await put(0.1, 3600_000)).json.book.progress, 0.5, 'телефон был без сети и прислал старое место')
    assert.equal((await put(0.3, 0)).json.book.progress, 0.3, 'вернуться назад можно')
    assert.equal((await put(7, 0)).status, 400)
    assert.ok((await put(1, 0)).json.book.finishedAt)
})

test('запросы с чужого сайта и чужие адреса обложек отклоняются', async () => {
    const { json } = await call('GET', '/api/books', { cookie: anna }), id = json.books[0].id
    assert.equal((await call('DELETE', `/api/books/${id}`, { cookie: anna, headers: { origin: 'https://evil.example' } })).status, 403)
    for (const url of ['http://127.0.0.1/', 'https://evil.example/a.jpg', 'https://openlibrary.org.evil.example/a.jpg', 'https://user@169.254.169.254/'])
        assert.equal((await call('PUT', `/api/books/${id}/cover`, { cookie: anna, body: { url } })).status, 400, url)
})

test('каталог отвечает и без загруженных данных', async () => {
    const r = await call('GET', '/api/catalog/home', { cookie: anna })
    assert.deepEqual([r.status, r.json.sections, r.json.loading], [200, [], true])
    assert.equal((await call('POST', '/api/catalog/add', { cookie: anna, body: { source: 'gutenberg', id: '../../etc' } })).status, 404)
})

test('за прокси: кука только по HTTPS, подделанный адрес не обходит защиту от перебора', async () => {
    const login = headers => call('POST', '/api/auth/login', { body: { login: 'anna', password: headers.ok ? 'long-password' : 'wrong' }, headers: { 'x-forwarded-proto': 'https', 'x-forwarded-for': headers.from } })
    const good = await login({ ok: true, from: '10.0.0.1' })
    assert.match(String(good.headers['set-cookie']), /Secure/)
    const codes = []
    for (let i = 0; i < 12; i++) codes.push((await login({ from: `1.2.3.${i}, 10.0.0.2` })).status)
    assert.deepEqual(codes.slice(9), [401, 429, 429])
    assert.equal((await login({ ok: true, from: '10.0.0.3' })).status, 200)
})
