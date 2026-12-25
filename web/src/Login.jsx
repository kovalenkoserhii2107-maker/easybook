import { useState } from 'preact/hooks'
import { api, boot, useApp } from './api.js'

export function Login() {
    const { signup, empty, offline } = useApp()
    const [choice, setCreate] = useState(null)
    const create = choice ?? (signup === 'invite' && empty)
    const isNew = signup === 'open' || create
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    const submit = async e => {
        e.preventDefault()
        const f = Object.fromEntries(new FormData(e.target))
        setBusy(true); setError('')
        try {
            await api(isNew ? '/auth/register' : '/auth/login', { method: 'POST', body: f })
            await boot()
        } catch (err) { setError(err.message) }
        setBusy(false)
    }
    return (
        <main class="login">
            <div class="login-art" aria-hidden="true">
                {[[74, 0.35], [92, 0], [66, 0.8], [84, 0.15], [100, 0.55], [70, 0]].map(([h, r], i) => <span key={i} style={{ height: `${h}%` }}>{r > 0 && <i class="ribbon" style={{ '--read': r }} />}</span>)}
            </div>
            <form onSubmit={submit}>
                <h1>{isNew ? 'Заведите свою полку' : 'Ваша полка ждёт'}</h1>
                <p>{isNew ? 'Книги, закладки и место, где вы остановились, будут под этим логином на телефоне и компьютере.' : 'Войдите, чтобы продолжить с того же места.'}</p>
                <label>Логин<input name="login" autocomplete="username" autocapitalize="none" required minlength="2" /></label>
                <label>Пароль<input name="password" type="password" autocomplete={isNew ? 'new-password' : 'current-password'} required minlength={isNew ? 8 : 1} /></label>
                {isNew && signup === 'invite' && <label>{empty ? 'Код владельца' : 'Код приглашения'}<input name="invite" autocomplete="off" required /></label>}
                {(error || offline) && <p class="error" role="alert">{error || 'Нет связи с сервером. Проверьте интернет.'}</p>}
                <button class="button" disabled={busy}>{isNew ? 'Создать полку' : 'Войти'}</button>
                {signup === 'invite' && !empty && <button type="button" class="text-button" onClick={() => setCreate(!create)}>{create ? 'У меня уже есть полка' : 'У меня есть код приглашения'}</button>}
            </form>
        </main>
    )
}
