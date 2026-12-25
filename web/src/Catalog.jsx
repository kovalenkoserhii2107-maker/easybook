import { useEffect, useRef, useState } from 'preact/hooks'
import { api, mergeBook, store, toast, useApp } from './api.js'
import { Cover, Dialog, Icon, LANGS, go } from './ui.jsx'
import { BookCell } from './Shelf.jsx'
import { watchProcessing } from './upload.js'

// Подборки остаются под рукой: при возвращении видны сразу, а свежие подгружаются следом.
const homes = {}

export function Catalog() {
    const { genres } = useApp()
    const [lang, setLang] = useState(store.read('catalogLang', ''))
    const [genre, setGenre] = useState('')
    const [draft, setDraft] = useState('')
    const [q, setQ] = useState('')
    const [home, setHome] = useState(homes[lang] ?? null)
    const [found, setFound] = useState(null)
    const [error, setError] = useState('')
    const [loading, setLoading] = useState(false)
    const [attempt, setAttempt] = useState(0)
    const [open, setOpen] = useState(null)
    const [langs, setLangs] = useState([])
    const [filling, setFilling] = useState(false)
    const abort = useRef()
    const searching = !!(q || genre)

    const load = async page => {
        abort.current?.abort()
        const { signal } = abort.current = new AbortController()
        setLoading(true); setError('')
        try {
            if (searching) {
                const r = await api(`/catalog/search?${new URLSearchParams({ q, genre, lang, page })}`, { signal })
                setFound(old => ({ page, next: r.next, books: page > 1 ? [...old.books, ...r.books.filter(b => !old.books.some(o => o.source === b.source && o.id === b.id))] : r.books }))
                setFilling(r.loading)
            } else {
                const r = await api(`/catalog/home?lang=${lang}`, { signal })
                setHome(r.sections); setLangs(r.languages); setFilling(r.loading)
            }
        } catch (e) {
            if (e.name === 'AbortError') return
            setError(e.message)
        }
        setLoading(false)
    }
    useEffect(() => { document.title = 'Библиотеки, Easybook'; setFound(null); if (!searching) setHome(homes[lang] ?? null); load(1); return () => abort.current?.abort() }, [q, genre, lang, attempt])

    // Первая загрузка большого каталога занимает до минуты, обновим страницу сами.
    useEffect(() => { if (!filling) return; const t = setTimeout(() => setAttempt(a => a + 1), 8000); return () => clearTimeout(t) }, [filling, attempt])

    useEffect(() => { if (home) homes[lang] = home }, [home])

    const onShelf = (book, shelfId) => {
        const mark = list => list?.map(b => b.source === book.source && b.id === book.id ? { ...b, shelfId } : b)
        setHome(h => h?.map(s => ({ ...s, books: mark(s.books) })))
        setFound(f => f && { ...f, books: mark(f.books) })
        setOpen(o => o && { ...o, shelfId })
    }
    const cells = list => list.map(b => <BookCell key={`${b.source}:${b.id}`} book={{ ...b, status: 'ready' }} sub={b.shelfId ? 'На вашей полке' : b.author} onOpen={() => setOpen(b)} />)

    return (
        <>
            <form class="library-search" role="search" onSubmit={e => { e.preventDefault(); setQ(draft.trim()) }}>
                <h1>Бесплатные книги из открытых библиотек</h1>
                <div class="search-row">
                    <label class="field-search big"><Icon name="search" /><input type="search" placeholder="Название или автор" aria-label="Поиск в библиотеках" value={draft} onInput={e => { setDraft(e.target.value); if (!e.target.value) setQ('') }} /></label>
                    <select aria-label="Язык книг" value={lang} onChange={e => { setLang(e.target.value); store.write('catalogLang', e.target.value) }}>
                        <option value="">Все языки</option>{Object.entries(LANGS).filter(([k]) => k === lang || !langs.length || langs.includes(k)).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </select>
                    <button class="button">Найти</button>
                </div>
            </form>
            <div class="chips" role="group" aria-label="Жанр">
                <button aria-pressed={!genre} onClick={() => setGenre('')}>Подборки</button>
                {genres.filter(g => g.id !== 'comics').map(g => <button key={g.id} aria-pressed={genre === g.id} onClick={() => setGenre(genre === g.id ? '' : g.id)}>{g.name}</button>)}
            </div>
            {filling && <p class="hint" role="status">Каталог Project Gutenberg ещё загружается. Книги появятся здесь сами.</p>}
            {error && <p class="nothing" role="alert">{error} <button class="text-button" onClick={() => setAttempt(attempt + 1)}>Повторить</button></p>}
            {loading && !found && !error && (searching || !home) && <ul class="shelf ghost" aria-label="Загружаем книги">{Array.from({ length: 12 }, (_, i) => <li class="cell" key={i}><span class="cell-open"><span class="cover" style={{ '--ratio': 0.67 }}><span class="cloth blank" /></span></span></li>)}</ul>}
            {searching && found && !error && (
                <section aria-label="Найденные книги">
                    {found.books.length ? <ul class="shelf">{cells(found.books)}</ul> : <p class="nothing">Ничего не нашлось. Попробуйте другой язык или одно слово из названия.</p>}
                    {found.next && <p class="center-row"><button class="button quiet" disabled={loading} onClick={() => load(found.page + 1)}>{loading ? 'Загружаем…' : 'Показать ещё'}</button></p>}
                </section>
            )}
            {!searching && home && !error && (home.length ? home.map(s => (
                <section class="rail" key={s.id} aria-labelledby={`s-${s.id}`}>
                    <div class="rail-head"><h2 id={`s-${s.id}`}>{s.title}</h2>{s.genre && <button class="text-button" onClick={() => setGenre(s.genre)}>Весь жанр</button>}</div>
                    <ul class="shelf single">{cells(s.books)}</ul>
                </section>
            )) : <p class="nothing">На этом языке подборок пока нет. Попробуйте поиск или другой язык.</p>)}
            {open && <CatalogDialog book={open} onClose={() => setOpen(null)} onShelf={onShelf} />}
        </>
    )
}

function CatalogDialog({ book, onClose, onShelf }) {
    const { genres } = useApp()
    const [busy, setBusy] = useState('')
    const [text, setText] = useState('')
    useEffect(() => { api(`/catalog/about?${new URLSearchParams({ source: book.source, id: book.id })}`).then(r => setText(r.description), () => {}) }, [book.id])
    const names = book.genres.map(id => genres.find(g => g.id === id)?.name).filter(Boolean)
    const add = async read => {
        setBusy(read ? 'read' : 'add')
        try {
            let { book: b } = await api('/catalog/add', { method: 'POST', body: { source: book.source, id: book.id } })
            mergeBook(b)
            onShelf(book, b.id)
            while (read && b.status === 'processing') {
                await new Promise(r => setTimeout(r, 700))
                b = (await api(`/books/${b.id}`)).book
            }
            mergeBook(b)
            if (read && b.status === 'ready') return go(`/read/${b.id}`)
            if (b.status === 'error') toast(b.error)
            else { toast(`«${book.title}» на полке.`); watchProcessing() }
        } catch (e) { toast(e.message) }
        setBusy('')
    }
    return (
        <Dialog onClose={onClose} label={book.title}>
            <div class="about">
                <Cover book={book} size="cover-large" />
                <div>
                    <h2>{book.title}</h2>
                    {book.author && <p class="author">{book.author}</p>}
                    <dl>
                        {names.length > 0 && <><dt>Жанр</dt><dd>{names.join(', ')}</dd></>}
                        {LANGS[book.language] && <><dt>Язык</dt><dd>{LANGS[book.language]}</dd></>}
                        <dt>Источник</dt><dd><a href={book.page} target="_blank" rel="noreferrer">{book.sourceName}</a></dd>
                    </dl>
                    <div class="actions">
                        {book.shelfId ? <button class="button" onClick={() => add(true)} disabled={!!busy}>{busy ? 'Открываем…' : 'Читать'}</button> : <>
                            <button class="button" disabled={!!busy} onClick={() => add(true)}>{busy === 'read' ? 'Открываем…' : 'Читать'}</button>
                            <button class="button quiet" disabled={!!busy} onClick={() => add(false)}>{busy === 'add' ? 'Ставим на полку…' : 'На полку'}</button></>}
                    </div>
                </div>
                {text && <p class="description" lang="en">{text}</p>}
            </div>
        </Dialog>
    )
}
