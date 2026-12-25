import { useRef, useState } from 'preact/hooks'
import { api, mergeBook, setState, toast, useApp } from './api.js'
import { useSwap } from './motion.js'
import { Cover, Dialog, Icon, LANGS, percent, go } from './ui.jsx'

const size = n => n > 1048576 ? `${(n / 1048576).toFixed(1).replace('.', ',')} МБ` : `${Math.max(1, Math.round(n / 1024))} КБ`

export function BookDialog({ book, onClose }) {
    const { genres } = useApp()
    const [mode, setMode, swap] = useSwap('view')
    const [covers, setCovers] = useState(null)
    const [busy, setBusy] = useState(false)
    const shut = useRef()
    const run = async fn => { setBusy(true); try { await fn() } catch (e) { toast(e.message) } setBusy(false) }
    const patch = body => run(async () => { mergeBook((await api(`/books/${book.id}`, { method: 'PATCH', body })).book) })
    const setCover = opts => run(async () => { mergeBook((await api(`/books/${book.id}/cover`, { method: 'PUT', ...opts })).book); setMode('view') })
    const names = book.genres.map(id => genres.find(g => g.id === id)?.name).filter(Boolean)

    return (
        <Dialog onClose={onClose} label={book.title} control={shut}>
            <div class={swap} key={mode}>
            {mode === 'view' && (
                <div class="about">
                    <Cover book={book} progress={book.progress} finished={!!book.finishedAt} size="cover-large" />
                    <div>
                        <h2>{book.title}</h2>
                        {book.author && <p class="author">{book.author}</p>}
                        <dl>
                            {names.length > 0 && <><dt>Жанр</dt><dd>{names.join(', ')}</dd></>}
                            {LANGS[book.language] && <><dt>Язык</dt><dd>{LANGS[book.language]}</dd></>}
                            <dt>Файл</dt><dd>{book.format.toUpperCase()}, {size(book.size)}</dd>
                            {book.status === 'ready' && <><dt>Прочитано</dt><dd>{book.finishedAt ? 'полностью' : percent(book.progress)}</dd></>}
                        </dl>
                        {book.status === 'error' && <p class="error">{book.error}</p>}
                        {book.note && <p class="note">{book.note}</p>}
                        <div class="actions">
                            {book.status === 'ready' && <button class="button" onClick={() => go(`/read/${book.id}`)}>{book.progress > 0 && !book.finishedAt ? 'Читать дальше' : 'Читать'}</button>}
                            {book.status === 'ready' && <button class="button quiet" disabled={busy} onClick={() => patch({ finished: !book.finishedAt })}>{book.finishedAt ? 'Вернуть в непрочитанные' : 'Отметить прочитанной'}</button>}
                        </div>
                    </div>
                    {book.description && <p class="description">{book.description}</p>}
                    <div class="links">
                        <button class="text-button" onClick={() => setMode('edit')}>Изменить данные</button>
                        <button class="text-button" onClick={() => {
                            setMode('cover'); setCovers(null)
                            api(`/books/${book.id}/covers`).then(r => setCovers(r.covers), e => setCovers({ error: e.message }))
                        }}>Сменить обложку</button>
                        <a class="text-button" href={`/api/books/${book.id}/file/original`} download>Скачать файл</a>
                        <button class="text-button danger" onClick={() => setMode('delete')}>Убрать с полки</button>
                    </div>
                </div>
            )}
            {mode === 'edit' && (
                <form class="form" onSubmit={async e => {
                    e.preventDefault()
                    const f = new FormData(e.target)
                    await patch({ title: f.get('title'), author: f.get('author'), genres: f.getAll('genre') })
                    setMode('view')
                }}>
                    <h2>Данные книги</h2>
                    <label>Название<input name="title" value={book.title} required /></label>
                    <label>Автор<input name="author" value={book.author} /></label>
                    <fieldset><legend>Жанры, до пяти</legend><div class="chips wrap">
                        {genres.map(g => <label class="chip-check" key={g.id}><input type="checkbox" name="genre" value={g.id} defaultChecked={book.genres.includes(g.id)} /><span>{g.name}</span></label>)}
                    </div></fieldset>
                    <div class="actions"><button class="button" disabled={busy}>Сохранить</button><button type="button" class="button quiet" onClick={() => setMode('view')}>Отмена</button></div>
                </form>
            )}
            {mode === 'cover' && (
                <div class="form">
                    <h2>Обложка</h2>
                    {!covers && <p role="status">Ищем обложки в Open Library и Google Books…</p>}
                    {covers?.error && <p class="error">{covers.error}</p>}
                    {Array.isArray(covers) && !covers.length && <p>Для этой книги обложек не нашлось. Проверьте название и автора или загрузите свою картинку.</p>}
                    {Array.isArray(covers) && covers.length > 0 && <div class="cover-grid">
                        {covers.map(c => <button key={c.url} disabled={busy} onClick={() => setCover({ body: { url: c.url } })} title={`${c.title}, ${c.source}`}><img src={c.thumb} alt={`Обложка: ${c.title}, ${c.source}`} /></button>)}
                    </div>}
                    <div class="actions">
                        <label class="button quiet">Загрузить свою<input type="file" accept="image/*" class="hidden-input" onChange={e => e.target.files[0] && setCover({ raw: e.target.files[0] })} /></label>
                        <button class="button quiet" onClick={() => setMode('view')}>Назад</button>
                    </div>
                </div>
            )}
            {mode === 'delete' && (
                <div class="form">
                    <h2>Убрать «{book.title}»?</h2>
                    <p>Файл, прогресс и закладки удалятся на всех устройствах. Вернуть их не получится, только загрузить книгу заново.</p>
                    <div class="actions">
                        <button class="button danger" disabled={busy} onClick={() => run(async () => {
                            await api(`/books/${book.id}`, { method: 'DELETE' })
                            await shut.current()
                            setState(s => ({ books: s.books.filter(b => b.id !== book.id) }))
                            toast(`«${book.title}» убрана с полки.`)
                        })}><Icon name="trash" />Убрать с полки</button>
                        <button class="button quiet" onClick={() => setMode('view')}>Оставить</button>
                    </div>
                </div>
            )}
            </div>
        </Dialog>
    )
}
