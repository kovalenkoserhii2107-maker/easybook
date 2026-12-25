import '@fontsource-variable/literata/wght.css'
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { api, flushProgress, getState, localProgress, mergeBook, saveProgress, store, toast } from '../api.js'
import { dissolve, useLinger, useSheet, useSwap } from '../motion.js'
import { Icon, Segments, go, percent } from '../ui.jsx'
import { FlowView } from './FlowView.jsx'
import { PagesView } from './PagesView.jsx'
import { FONTS, MARGINS, THEMES, fontFaces, loadSettings, saveSettings } from './settings.js'

const uid = () => crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`

export function Reader({ id, opening, onOpen }) {
    const [book, setBook] = useState(null)
    const [mode, setMode] = useState(null)
    const [file, setFile] = useState(null)
    // Файл принадлежит своему режиму: новый вид не должен получить чужой.
    const blob = file?.mode === mode ? file.blob : null
    const [error, setError] = useState('')
    const [settings, setSettings] = useState(loadSettings)
    const [chrome, setChrome] = useState(true)
    const [panel, setPanel] = useState(null)
    const [place, setPlace] = useState(null)
    const [marks, setMarks] = useState([])
    const [image, setImage] = useState(null)
    const [nav, setNav] = useState(null)
    const start = useRef(null)
    const known = useRef(null)
    const ready = useRef(false)
    const theme = THEMES[settings.theme]
    // Ползунок едет за пальцем сразу, а книга переходит, когда его отпустили.
    const [scrub, setScrub] = useState(null)
    const shownPanel = useLinger(panel), shownImage = useLinger(image, 260)
    const change = patch => {
        const apply = () => setSettings(s => { const n = { ...s, ...patch }; saveSettings(n); return n })
        patch.theme ? dissolve(apply) : apply()
    }
    const close = () => history.state?.inner ? history.back() : go('/', true)
    const saveMarks = list => { setMarks(list); store.write('marks', { ...store.read('marks', {}), [id]: list }) }

    // Книга и место: берём с сервера, без сети — то, что сохранено здесь.
    useEffect(() => {
        let dead = false
        ;(async () => {
            let b
            try {
                const r = await api(`/books/${id}`)
                b = r.book
                saveMarks(r.bookmarks)
            } catch (e) {
                b = getState().books?.find(x => x.id === id)
                if (!b || e.status === 404) throw e
                setMarks(store.read('marks', {})[id] ?? [])
            }
            if (dead) return
            if (b.status !== 'ready') throw new Error(b.status === 'error' ? b.error : 'Книга ещё готовится. Загляните через минуту.')
            const mine = localProgress(id)
            const from = mine && mine.at > (b.progressAt ?? 0) ? mine : { position: b.position, fraction: b.progress }
            start.current = b.finishedAt && from.fraction >= 0.985 ? null : from
            known.current = b.progressAt
            document.title = b.title
            setBook(b)
            setMode(b.modes.includes(from.position?.mode) ? from.position.mode : b.modes[0])
        })().catch(e => !dead && setError(e.message))
        return () => { dead = true; flushProgress() }
    }, [id])

    useEffect(() => {
        if (!mode) return
        let dead = false
        setNav(null); ready.current = false
        fetch(`/api/books/${id}/file/${mode}`).then(r => { if (!r.ok) throw new Error('Файл книги не загрузился.'); return r.blob() })
            .then(b => !dead && setFile({ mode, blob: b }), () => !dead && setError('Эта книга ещё не сохранена на устройстве, а связи с сервером нет.'))
        return () => { dead = true }
    }, [mode])

    // Пока читаем, экран не гаснет. Вернулись к книге — проверяем, не читали ли её с другого устройства.
    useEffect(() => {
        let lock
        const wake = () => navigator.wakeLock?.request('screen').then(l => { lock = l }, () => {})
        const back = async () => {
            if (document.hidden) return
            wake()
            await flushProgress()
            if (localProgress(id)) return
            const r = await api(`/books/${id}`).catch(() => null)
            if (!r || !r.book.progressAt || r.book.progressAt <= known.current) return
            const moved = Math.abs(r.book.progress - (start.current?.fraction ?? 0)) > 0.002
            known.current = r.book.progressAt
            mergeBook(r.book)
            saveMarks(r.bookmarks)
            if (moved) toast(`На другом устройстве вы дочитали до ${percent(r.book.progress)}.`, { label: 'Перейти', run: () => { start.current = { position: r.book.position, fraction: r.book.progress }; jump(r.book.position, r.book.progress) } })
        }
        wake()
        document.addEventListener('visibilitychange', back)
        return () => { document.removeEventListener('visibilitychange', back); lock?.release?.().catch(() => {}) }
    }, [id, nav, mode])

    const jump = (position, fraction) => {
        if (position?.mode !== mode) return mode && nav?.goToFraction(fraction)
        position.mode === 'flow' ? nav?.goTo(position.cfi) : nav?.goTo(position)
    }
    const onMove = p => {
        setPlace(p); setScrub(null)
        // Само открытие книги — ещё не чтение: не перетираем прогресс с другого устройства.
        if (!ready.current) return
        const last = start.current
        if (last && last.position?.cfi === p.position.cfi && last.position?.page === p.position.page) return
        start.current = { position: p.position, fraction: p.fraction }
        known.current = Date.now()
        saveProgress(id, p.position, p.fraction)
    }
    useEffect(() => { if (error) onOpen() }, [error])
    const onReady = n => { setNav(n); onOpen(); setTimeout(() => { ready.current = true }, 300); setTimeout(() => setChrome(c => panel ? c : false), 2200) }

    useEffect(() => {
        const key = e => {
            if (e.target.closest?.('input, select, textarea')) return
            const k = e.key
            if (k === 'Escape') return image ? setImage(null) : panel ? setPanel(null) : close()
            if (panel || image) return
            if (k === 'ArrowLeft') nav?.left()
            else if (k === 'ArrowRight') nav?.right()
            else if (['PageDown', 'ArrowDown'].includes(k) || (k === ' ' && !e.shiftKey)) { e.preventDefault?.(); nav?.next() }
            else if (['PageUp', 'ArrowUp'].includes(k) || k === ' ') { e.preventDefault?.(); nav?.prev() }
        }
        addEventListener('keydown', key)
        return () => removeEventListener('keydown', key)
    }, [nav, panel, image, mode])

    const marked = place && marks.find(m => m.position.mode === mode && (mode === 'pages' ? Math.floor(m.position.page) === Math.floor(place.position.page) : m.position.cfi === place.position.cfi))
    const toggleMark = async () => {
        if (!place) return
        try {
            const r = marked ? await api(`/books/${id}/bookmarks/${marked.id}`, { method: 'DELETE' })
                : await api(`/books/${id}/bookmarks`, { method: 'POST', body: { id: uid(), position: place.position, fraction: place.fraction, label: place.position.label, excerpt: nav?.excerpt() } })
            saveMarks(r.bookmarks)
            toast(marked ? 'Закладка снята.' : 'Закладка поставлена.')
        } catch (e) { toast(e.status === 0 ? 'Закладку можно поставить, когда вернётся связь.' : e.message) }
    }
    const switchMode = m => { start.current = { position: null, fraction: place?.fraction ?? start.current?.fraction ?? 0 }; setMode(m) }
    const left = useMemo(() => {
        if (!place?.minutes) return ''
        const m = place.minutes * (['ru', 'uk'].includes(book?.language) ? 0.65 : 1)
        return m < 1 ? '' : m < 60 ? `осталось ${Math.round(m)} мин` : `осталось ${Math.round(m / 60)} ч`
    }, [place, book])

    const vars = { '--bg': theme.bg, '--fg': theme.fg, '--dim': theme.dim, '--panel': theme.panel, '--link': theme.link, colorScheme: theme.dark ? 'dark' : 'light' }
    if (error) return <main class="center"><p role="alert">{error}</p><button class="button" onClick={() => go('/', true)}>Вернуться на полку</button></main>
    const View = mode === 'pages' ? PagesView : FlowView
    const at = scrub ?? place?.fraction ?? start.current?.fraction ?? 0
    const togglePanel = p => setPanel(panel === p ? null : p)
    return (
        <div class={`reader ${chrome || panel ? 'with-chrome' : ''} ${opening ? 'opening' : ''} ${nav ? '' : 'waiting'} reader-${mode}`} style={vars}>
            {blob && <View key={mode} blob={blob} ext={book.files[mode]} start={start.current} settings={settings} onReady={onReady} onMove={onMove}
                onTap={() => panel ? setPanel(null) : setChrome(c => !c)} onImage={(src, alt) => setImage({ src, alt })} onError={() => setError('Эту книгу не получилось показать: файл устроен необычно.')} />}
            {!nav && <p class="reader-wait" role="status">Открываем книгу…</p>}

            <header class="reader-top" inert={!(chrome || panel)}>
                <button class="icon-button" onClick={close} aria-label="Вернуться на полку"><Icon name="back" /></button>
                <p class="reader-title">{book?.title}</p>
                <button class="icon-button" onClick={toggleMark} aria-pressed={!!marked} aria-label={marked ? 'Снять закладку' : 'Поставить закладку'}><Icon name="mark" fill={!!marked} /></button>
                <button class="icon-button" onClick={() => togglePanel('toc')} aria-expanded={panel === 'toc'} aria-label="Содержание, закладки и поиск"><Icon name="list" /></button>
                <button class="icon-button" onClick={() => togglePanel('look')} aria-expanded={panel === 'look'} aria-label="Вид страницы"><Icon name="text" /></button>
            </header>

            {place && <div class="reader-line" aria-hidden="true"><span>{place.position.label ?? ''}</span><span>{percent(place.fraction)}</span></div>}
            <footer class="reader-bottom" inert={!(chrome || panel)}>
                <input type="range" min="0" max="1" step="0.001" value={at} aria-label="Место в книге" aria-valuetext={percent(at)} onInput={e => setScrub(Number(e.target.value))} onChange={e => nav?.goToFraction(Number(e.target.value))} style={{ '--at': at }} />
                <p><span>{place?.position.label ?? ''}</span><span>{[percent(at), scrub == null && left].filter(Boolean).join(', ')}</span></p>
            </footer>

            {shownPanel && <Panel title={shownPanel === 'toc' ? 'Навигация' : 'Вид страницы'} leaving={!panel} onClose={() => setPanel(null)}>
                {shownPanel === 'toc' ? <TocPanel nav={nav} place={place} marks={marks} onGo={t => { nav.goTo(t); if (innerWidth < 900) setPanel(null) }} onMark={m => { jump(m.position, m.fraction); if (innerWidth < 900) setPanel(null) }}
                onDrop={async m => saveMarks((await api(`/books/${id}/bookmarks/${m.id}`, { method: 'DELETE' }).catch(() => ({ bookmarks: marks }))).bookmarks)} />
                    : <LookPanel settings={settings} change={change} book={book} mode={mode} fixed={nav?.fixed} onMode={switchMode} />}
            </Panel>}
            {shownImage && <button class={`lightbox ${image ? '' : 'leaving'}`} onClick={() => setImage(null)} aria-label="Закрыть картинку"><img src={shownImage.src} alt={shownImage.alt ?? ''} /></button>}
        </div>
    )
}

function Panel({ title, leaving, onClose, children }) {
    const ref = useRef()
    useSheet(ref, onClose)
    // Открыли снова, пока шторка уходила: возвращаем её на место.
    useEffect(() => { if (!leaving) { ref.current.style.translate = ''; ref.current.style.removeProperty('--pull') } }, [leaving])
    return (
        <aside class={`panel ${leaving ? 'leaving' : ''}`} aria-label={title} inert={leaving} ref={ref}>
            <span class="grab" aria-hidden="true" />
            <div class="panel-head"><h2>{title}</h2><button class="icon-button" onClick={onClose} aria-label="Закрыть"><Icon name="close" /></button></div>
            {children}
        </aside>
    )
}

const Stepper = ({ show, less, more, onStep, atMin, atMax }) => (
    <div class="stepper"><button onClick={() => onStep(-1)} disabled={atMin} aria-label={less}><Icon name="minus" /></button><output>{show}</output><button onClick={() => onStep(1)} disabled={atMax} aria-label={more}><Icon name="plus" /></button></div>
)

function TocPanel({ nav, place, marks, onGo, onMark, onDrop }) {
    const [tab, setTab, swap] = useSwap('toc')
    const [found, setFound] = useState(null)
    const run = useRef(0)
    const current = useRef()
    useEffect(() => { current.current?.scrollIntoView({ block: 'center' }) }, [tab])
    useEffect(() => () => { run.current++; nav?.clearSearch?.() }, [])
    const search = async e => {
        e.preventDefault()
        const q = new FormData(e.target).get('q').trim()
        const me = ++run.current
        if (!q) return setFound(null)
        const list = []
        setFound({ list, busy: true })
        for await (const r of nav.search(q)) {
            if (me !== run.current) return
            if (r === 'done') break
            if (r.subitems) { list.push(...r.subitems.map(s => ({ ...s, label: r.label }))); setFound({ list: list.slice(0, 200), busy: true }) }
            if (list.length > 200) break
        }
        setFound({ list: list.slice(0, 200), busy: false })
    }
    const tree = items => (
        <ol>{items.map((t, i) => {
            const on = place?.href != null && t.href === place.href
            return <li key={i}><button ref={on ? current : null} aria-current={on ? 'true' : undefined} onClick={() => t.href != null && onGo(t.href)}>{t.label || 'Без названия'}</button>{t.subitems?.length > 0 && tree(t.subitems)}</li>
        })}</ol>
    )
    return (
        <>
            <Segments label="Раздел" value={tab} onPick={setTab} options={[['toc', 'Содержание'], ['marks', 'Закладки'], ...(nav?.search && !nav.fixed ? [['search', 'Поиск']] : [])]} />
            <div class={`panel-scroll ${swap}`} key={tab}>
                {tab === 'toc' && (nav?.toc?.length ? <nav class="toc" aria-label="Содержание">{tree(nav.toc)}</nav> : <p class="hint">В этой книге нет содержания.</p>)}
                {tab === 'marks' && (marks.length ? <ul class="marks">{marks.map(m => (
                    <li key={m.id}><button onClick={() => onMark(m)}><b>{m.label || 'Закладка'}, {percent(m.fraction)}</b><span>{m.excerpt}</span></button>
                        <button class="icon-button" onClick={() => onDrop(m)} aria-label="Удалить закладку"><Icon name="close" /></button></li>
                ))}</ul> : <p class="hint">Закладок пока нет. Нажмите на ленту вверху, чтобы отметить страницу.</p>)}
                {tab === 'search' && <>
                    <form class="search-in" onSubmit={search}><label class="field-search"><Icon name="search" /><input name="q" type="search" placeholder="Слово или фраза" aria-label="Найти в книге" autofocus /></label></form>
                    {found && <p class="hint" role="status">{found.busy ? 'Ищем…' : found.list.length ? `Найдено: ${found.list.length >= 200 ? 'больше 200' : found.list.length}` : 'Ничего не нашлось.'}</p>}
                    {found && <ul class="marks">{found.list.map((r, i) => <li key={i}><button onClick={() => onGo(r.cfi)}><b>{r.label}</b><span>{r.excerpt.pre}<mark>{r.excerpt.match}</mark>{r.excerpt.post}</span></button></li>)}</ul>}
                </>}
            </div>
        </>
    )
}

function LookPanel({ settings: s, change, book, mode, fixed, onMode }) {
    // Названия шрифтов показываем ими самими.
    const faces = useMemo(() => Object.keys(FONTS).filter(f => FONTS[f].stack).map(fontFaces).join('\n'), [])
    const step = (key, d, min, max) => change({ [key]: Math.round(Math.min(max, Math.max(min, s[key] + d)) * 100) / 100 })
    const range = (k, d, min, max) => ({ onStep: dir => step(k, dir * d, min, max), atMin: s[k] <= min, atMax: s[k] >= max })
    return (
        <>
            <style>{faces}</style>
            <div class="panel-scroll look">
                {book.modes.length > 1 && <Segments label="Как показывать" value={mode} onPick={onMode} options={[['flow', 'Текстом'], ['pages', 'Как в оригинале']]} />}
                <h3>Фон</h3>
                <div class="swatches" role="group" aria-label="Фон">{Object.entries(THEMES).map(([k, t]) => <button key={k} aria-pressed={s.theme === k} onClick={() => change({ theme: k })} style={{ background: t.bg, color: t.fg }}>{t.name}</button>)}</div>
                {mode === 'pages' ? <><h3>Масштаб</h3><Stepper {...range('zoom', 0.25, 0.5, 4)} show={`${Math.round(s.zoom * 100)} %`} less="Уменьшить" more="Увеличить" /></> : !fixed && <>
                    <h3>Размер текста</h3><Stepper {...range('size', 1, 12, 40)} show={s.size} less="Мельче" more="Крупнее" />
                    <h3>Шрифт</h3>
                    <div class="fonts" role="group" aria-label="Шрифт">{Object.entries(FONTS).map(([k, f]) => <button key={k} aria-pressed={s.font === k} onClick={() => change({ font: k })} style={{ fontFamily: f.stack ?? 'inherit' }}>{f.name}</button>)}</div>
                    <h3>Расстояние между строками</h3><Stepper {...range('line', 0.1, 1.1, 2.2)} show={s.line.toFixed(1).replace('.', ',')} less="Плотнее" more="Свободнее" />
                    <h3>Поля</h3><Segments label="Поля" value={s.margins} onPick={margins => change({ margins })} options={Object.entries(MARGINS).map(([k, m]) => [k, m.name])} />
                    <h3>Листание</h3><Segments label="Листание" value={s.flow} onPick={flow => change({ flow })} options={[['paginated', 'Страницами'], ['scrolled', 'Прокруткой']]} />
                    <label class="switch">Ровнять по ширине и переносить слова<input type="checkbox" role="switch" checked={s.justify} onChange={e => change({ justify: e.target.checked })} /></label>
                </>}
            </div>
        </>
    )
}
