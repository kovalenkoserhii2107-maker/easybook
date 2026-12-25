import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { api, forget, setState, useApp } from './api.js'
import { useGlide } from './motion.js'
import { Cover, Icon, Link, Segments, percent, go } from './ui.jsx'
import { BookDialog } from './BookDialog.jsx'
import { watchProcessing } from './upload.js'

const SORTS = { recent: 'Недавно открытые', added: 'Недавно добавленные', title: 'По названию', author: 'По автору' }
const STATES = { all: 'Все', reading: 'Читаю', new: 'Не начатые', done: 'Прочитанные' }
const stateOf = b => b.finishedAt ? 'done' : b.progress > 0 ? 'reading' : 'new'
const coll = new Intl.Collator('ru', { numeric: true })

export function BookCell({ book, onOpen, onMore, sub }) {
    return (
        <li class={`cell ${book.status ?? ''}`} data-key={book.id} data-fresh={Date.now() - book.addedAt < 15_000 ? '1' : undefined}>
            <button class="cell-open" onClick={onOpen} aria-label={`${book.title}, ${book.author}`}>
                <Cover book={book} progress={book.progress} finished={!!book.finishedAt} />
                <span class="cell-text"><b>{book.title}</b><span>{sub ?? book.author}</span></span>
            </button>
            {onMore && <button class="icon-button cell-more" onClick={onMore} aria-label={`О книге «${book.title}»`}><Icon name="more" /></button>}
        </li>
    )
}

// Вернулись из книги — полка такая же, какой её оставили.
const kept = { state: 'all', genre: '', sort: 'recent', query: '' }

export function Shelf() {
    const { books, genres, uploads, user } = useApp()
    const [state, setStateFilter] = useState(kept.state)
    const [genre, setGenre] = useState(kept.genre)
    const [sort, setSort] = useState(kept.sort)
    const [query, setQuery] = useState(kept.query)
    const [open, setOpen] = useState(null)
    const shelf = useRef()
    useGlide(shelf)
    Object.assign(kept, { state, genre, sort, query })
    useEffect(() => { document.title = 'Easybook'; if (books?.some(b => b.status === 'processing')) watchProcessing() }, [books])

    const list = books ?? []
    const present = useMemo(() => new Set(list.flatMap(b => b.genres)), [books])
    const shown = useMemo(() => {
        const q = query.trim().toLowerCase()
        const by = {
            recent: (a, b) => Math.max(b.progressAt ?? 0, b.addedAt) - Math.max(a.progressAt ?? 0, a.addedAt), added: (a, b) => b.addedAt - a.addedAt,
            title: (a, b) => coll.compare(a.title, b.title), author: (a, b) => coll.compare(a.author.split(' ').at(-1), b.author.split(' ').at(-1)) || coll.compare(a.title, b.title),
        }[sort]
        return list.filter(b => (state === 'all' || stateOf(b) === state) && (!genre || b.genres.includes(genre))
            && (!q || `${b.title} ${b.author}`.toLowerCase().includes(q))).sort(by)
    }, [books, state, genre, sort, query])
    const current = useMemo(() => list.filter(b => b.status === 'ready' && b.progress > 0 && !b.finishedAt).sort((a, b) => b.progressAt - a.progressAt)[0], [books])

    if (!books) return <p class="center">Загружаем полку…</p>
    const openBook = b => b.status === 'ready' ? go(`/read/${b.id}`) : setOpen(b.id)
    const caption = b => b.status === 'processing' ? 'Готовим к чтению…' : b.status === 'error' ? 'Не открылась' : b.finishedAt ? 'Прочитана' : b.progress > 0 ? percent(b.progress) : b.author

    return (
        <>
            {current && (
                <section class="current" aria-label="Продолжить чтение">
                    <Cover book={current} progress={current.progress} size="cover-large" />
                    <div>
                        <h1>{current.title}</h1>
                        <p class="author">{current.author}</p>
                        <p class="where">{current.position?.label ? `${current.position.label}, прочитано ${percent(current.progress)}` : `Прочитано ${percent(current.progress)}`}</p>
                        <Link class="button" href={`/read/${current.id}`}>Читать дальше</Link>
                    </div>
                </section>
            )}
            {!list.length && !uploads.length && (
                <section class="empty">
                    <h1>Полка пока пустая</h1>
                    <p>Перетащите сюда файл или нажмите «Загрузить книгу». Подойдут EPUB, FB2, MOBI, AZW3, PDF, DjVu, DOC, DOCX, RTF, ODT, TXT, HTML, Markdown, CBZ и CBR, в том числе в ZIP.</p>
                    <Link class="button" href="/library">Найти бесплатную книгу</Link>
                </section>
            )}
            {(list.length > 0 || uploads.length > 0) && (
                <section aria-label="Книги на полке">
                    <div class="filters">
                        <Segments label="Состояние" value={state} options={Object.entries(STATES)} onPick={setStateFilter} />
                        <label class="field-search"><Icon name="search" /><input type="search" placeholder="Поиск" aria-label="Поиск по полке" value={query} onInput={e => setQuery(e.target.value)} /></label>
                        <select aria-label="Порядок" value={sort} onChange={e => setSort(e.target.value)}>{Object.entries(SORTS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
                    </div>
                    {present.size > 0 && (
                        <div class="chips" role="group" aria-label="Жанр">
                            <button aria-pressed={!genre} onClick={() => setGenre('')}>Все жанры</button>
                            {genres.filter(g => present.has(g.id)).map(g => <button key={g.id} aria-pressed={genre === g.id} onClick={() => setGenre(genre === g.id ? '' : g.id)}>{g.name}</button>)}
                        </div>
                    )}
                    <ul class="shelf" ref={shelf}>
                        {uploads.map(u => (
                            <li class="cell processing" key={`u${u.id}`} data-key={`u${u.id}`} data-fresh="1">
                                <span class="cell-open"><span class="cover" style={{ '--ratio': 0.67 }}><span class="cloth loading" style={{ '--done': u.done }}><b>{u.name}</b></span></span>
                                    <span class="cell-text"><b>{u.name}</b><span>{u.done < 1 ? `Загружаем, ${percent(u.done)}` : 'Почти готово…'}</span></span></span>
                            </li>
                        ))}
                        {shown.map(b => <BookCell key={b.id} book={b} sub={caption(b)} onOpen={() => openBook(b)} onMore={() => setOpen(b.id)} />)}
                    </ul>
                    {!shown.length && !uploads.length && <p class="nothing">Таких книг на полке нет. <button class="text-button" onClick={() => { setGenre(''); setStateFilter('all'); setQuery('') }}>Показать все</button></p>}
                </section>
            )}
            <footer class="account">Вы вошли как {user.login}. <button class="text-button" onClick={async () => {
                await api('/auth/logout', { method: 'POST' }).catch(() => {})
                await forget()
                setState({ user: null, books: null, signup: 'closed' })
                location.assign('/')
            }}>Выйти</button></footer>
            {open && list.some(b => b.id === open) && <BookDialog book={list.find(b => b.id === open)} onClose={() => setOpen(null)} />}
        </>
    )
}

