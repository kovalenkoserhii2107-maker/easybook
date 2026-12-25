import { randomBytes, scrypt as scryptCb, timingSafeEqual, createHash } from 'node:crypto'
import { promisify } from 'node:util'
import { config } from './config.js'

const scrypt = promisify(scryptCb)
const COOKIE = 'easybook'
const TTL = 180 * 24 * 3600_000
const sha = s => createHash('sha256').update(s).digest('hex')

async function hashPassword(password) {
    const salt = randomBytes(16)
    return `${salt.toString('hex')}:${(await scrypt(password, salt, 64)).toString('hex')}`
}
async function checkPassword(password, stored) {
    const [salt, hash] = stored.split(':').map(s => Buffer.from(s, 'hex'))
    return timingSafeEqual(await scrypt(password, salt, 64), hash)
}

export function authRoutes(app, db) {
    const q = {
        count: db.prepare('SELECT count(*) n FROM users'),
        byLogin: db.prepare('SELECT * FROM users WHERE login = ?'),
        addUser: db.prepare('INSERT INTO users (login, password, created_at) VALUES (?, ?, ?) RETURNING id, login'),
        addSession: db.prepare('INSERT INTO sessions VALUES (?, ?, ?)'),
        session: db.prepare('SELECT u.id, u.login, s.expires_at, s.token_hash FROM sessions s JOIN users u ON u.id = s.user_id WHERE token_hash = ? AND expires_at > ?'),
        extend: db.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?'),
        drop: db.prepare('DELETE FROM sessions WHERE token_hash = ?'),
        purge: db.prepare('DELETE FROM sessions WHERE expires_at < ?'),
    }
    q.purge.run(Date.now())

    // Код задан — он нужен всем, иначе на открытом адресе первым мог бы записаться посторонний.
    // Код не задан — создать можно только самый первый аккаунт.
    const mayJoin = invite => config.inviteCode ? invite === config.inviteCode : q.count.get().n === 0
    // Fly сам ставит этот заголовок; X-Forwarded-For посетитель может подделать.
    const addressOf = req => (config.onFly && req.headers['fly-client-ip']) || req.ip

    // Защита от перебора: 10 неудач с адреса за 15 минут.
    const fails = new Map()
    const blocked = ip => { const f = fails.get(ip); return f && f.until > Date.now() && f.n >= 10 }
    const fail = ip => {
        const f = fails.get(ip)
        if (fails.size > 10_000) fails.clear()
        fails.set(ip, f && f.until > Date.now() ? { n: f.n + 1, until: f.until } : { n: 1, until: Date.now() + 900_000 })
    }
    const setCookie = (req, reply, token) => reply.setCookie(COOKIE, token, {
        path: '/', httpOnly: true, sameSite: 'lax', secure: req.protocol === 'https', maxAge: TTL / 1000,
    })
    const start = (req, reply, user) => {
        const token = randomBytes(32).toString('base64url')
        q.addSession.run(sha(token), user.id, Date.now() + TTL)
        setCookie(req, reply, token)
        return { user: { login: user.login } }
    }

    app.decorateRequest('user', null)
    app.addHook('onRequest', async (req, reply) => {
        const token = req.cookies[COOKIE]
        if (token) {
            const s = q.session.get(sha(token), Date.now())
            if (s) {
                req.user = { id: s.id, login: s.login }
                if (s.expires_at - Date.now() < TTL / 2) {
                    q.extend.run(Date.now() + TTL, s.token_hash)
                    setCookie(req, reply, token)
                }
            }
        }
        const path = req.url.split('?')[0]
        if (path.startsWith('/api/') && !path.startsWith('/api/auth/') && !req.user)
            return reply.code(401).send({ error: 'Войдите, чтобы продолжить.' })
        // Запросы на изменение принимаем только со своей страницы.
        if (path.startsWith('/api/') && !['GET', 'HEAD'].includes(req.method)) {
            const origin = req.headers.origin
            if (origin && new URL(origin).host !== req.host) return reply.code(403).send({ error: 'Запрос с чужого сайта отклонён.' })
        }
    })

    app.get('/api/auth/me', req => ({
        user: req.user && { login: req.user.login },
        signup: config.inviteCode ? 'invite' : q.count.get().n === 0 ? 'open' : 'closed',
        empty: q.count.get().n === 0,
    }))
    app.post('/api/auth/register', async (req, reply) => {
        const { login, password, invite } = req.body ?? {}
        if (blocked(addressOf(req))) return reply.code(429).send({ error: 'Слишком много попыток. Попробуйте через 15 минут.' })
        if (!mayJoin(invite)) {
            fail(addressOf(req))
            return reply.code(403).send({ error: config.inviteCode ? 'Код не подошёл.' : 'Регистрация закрыта.' })
        }
        const name = String(login ?? '').trim()
        if (!/^[\p{L}\d._@+-]{2,64}$/u.test(name)) return reply.code(400).send({ error: 'Логин: от 2 символов, буквы, цифры, точка, дефис или почта.' })
        if (String(password ?? '').length < 8) return reply.code(400).send({ error: 'Пароль должен быть не короче 8 символов.' })
        const hash = await hashPassword(String(password))
        // Пока считался хеш, аккаунт мог появиться: проверяем ещё раз, без пауз.
        if (!mayJoin(invite)) return reply.code(403).send({ error: 'Регистрация закрыта.' })
        if (q.byLogin.get(name)) return reply.code(409).send({ error: 'Такой логин уже занят.' })
        return start(req, reply, q.addUser.get(name, hash, Date.now()))
    })
    app.post('/api/auth/login', async (req, reply) => {
        const { login, password } = req.body ?? {}
        if (blocked(addressOf(req))) return reply.code(429).send({ error: 'Слишком много попыток. Попробуйте через 15 минут.' })
        const user = q.byLogin.get(String(login ?? '').trim())
        const ok = user ? await checkPassword(String(password ?? ''), user.password) : (await hashPassword('x'), false)
        if (!ok) {
            fail(addressOf(req))
            return reply.code(401).send({ error: 'Логин или пароль не подошли.' })
        }
        fails.delete(addressOf(req))
        return start(req, reply, user)
    })
    app.post('/api/auth/logout', async (req, reply) => {
        if (req.cookies[COOKIE]) q.drop.run(sha(req.cookies[COOKIE]))
        reply.clearCookie(COOKIE, { path: '/' })
        return { ok: true }
    })
}
