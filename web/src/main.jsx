import '@fontsource-variable/geologica/wght.css'
import './style.css'
import { render } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { boot, flushProgress, loadShelf, useApp, getState } from './api.js'
import { calm, coverOf, fly, tick, useLinger, useThumb } from './motion.js'
import { Cover, Toasts, Icon, Link } from './ui.jsx'
import { THEMES, loadSettings } from './reader/themes.js'
import { Login } from './Login.jsx'
import { Shelf } from './Shelf.jsx'
import { Catalog } from './Catalog.jsx'
import { uploadFiles } from './upload.js'

const readId = path => /^\/read\/([\w-]+)/.exec(path)?.[1]

/** Пока книга открывается, на экране её обложка. Текст проявляется поверх. */
function LazyReader({ id }) {
    const [View, setView] = useState(null)
    const [failed, setFailed] = useState(false)
    const [opened, setOpened] = useState(false)
    const [book] = useState(() => getState().books?.find(b => b.id === id))
    const [bg] = useState(() => THEMES[loadSettings().theme].bg)
    const since = useRef(Date.now())
    useEffect(() => { import('./reader/Reader.jsx').then(m => setView(() => m.Reader), () => setFailed(true)) }, [])
    // Обложке нужно время долететь до середины.
    const onOpen = () => setTimeout(() => setOpened(true), calm() ? 0 : Math.max(0, 420 - (Date.now() - since.current)))
    if (failed) return <p class="center">Читалка не загрузилась. Проверьте интернет и обновите страницу.</p>
    return (
        <>
            <div class={`reader-stage ${opened ? 'leaving' : ''}`} style={{ '--bg': bg }} aria-hidden="true">{book && <Cover book={book} progress={book.progress} finished={!!book.finishedAt} />}</div>
            {View && <View id={id} opening={!opened} onOpen={onOpen} />}
        </>
    )
}

function Tabs({ catalog }) {
    const ref = useThumb('[aria-current]')
    return (
        <nav class="tabs" aria-label="Разделы" ref={ref}>
            <Link href="/" aria-current={!catalog ? 'page' : undefined}><Icon name="shelf" />Полка</Link>
            <Link href="/library" aria-current={catalog ? 'page' : undefined}><Icon name="globe" />Библиотеки</Link>
        </nav>
    )
}

function App() {
    const { user, offline } = useApp()
    const [path, setPath] = useState(location.pathname)
    const [arrive, setArrive] = useState(false)
    const [drag, setDrag] = useState(false)
    useEffect(() => {
        history.scrollRestoration = 'manual'
        let shown = location.pathname, shelfY = 0
        const on = e => {
            const was = shown, next = shown = location.pathname
            if (was === next) return readId(next) ? undefined : window.scrollTo({ top: 0, behavior: calm() ? 'auto' : 'smooth' })
            const from = readId(was), to = readId(next)
            if (was === '/' && to) shelfY = window.scrollY
            const update = async () => {
                setArrive(!from && !to)
                setPath(next)
                await tick()
                if (!to) window.scrollTo(0, from && next === '/' ? shelfY : 0)
            }
            // Если браузер уже показал свой жест «назад», второй раз не анимируем.
            if (e.hasUAVisualTransition || !from === !to) return update()
            if (to) fly(() => coverOf(to), update, () => document.querySelector('.reader-stage .cover'))
            else fly(() => {
                // Обложка всё время ждёт под страницей: возвращаем её на середину и отправляем на полку.
                const el = document.querySelector('.reader-stage .cover')
                el?.classList.add('ready')
                return el
            }, update, () => coverOf(from), 'home')
        }
        addEventListener('popstate', on)
        return () => removeEventListener('popstate', on)
    }, [])
    const reading = readId(path)
    const dropping = useLinger(drag ? 'on' : null, 250)
    useEffect(() => {
        if (!user || reading) return
        // Файл можно бросить в любое место окна.
        let depth = 0
        const has = e => e.dataTransfer?.types.includes('Files')
        const h = {
            dragenter: e => { if (has(e)) { depth++; setDrag(true) } }, dragleave: e => { if (has(e) && --depth <= 0) setDrag(false) },
            dragover: e => has(e) && e.preventDefault(),
            drop: e => { if (!has(e)) return; e.preventDefault(); depth = 0; setDrag(false); uploadFiles(e.dataTransfer.files) },
        }
        for (const k in h) addEventListener(k, h[k])
        return () => { for (const k in h) removeEventListener(k, h[k]) }
    }, [!!user, reading])

    if (user === undefined) return <div class="center" role="status">Загружаем полку…</div>
    if (!user) return <><Login /><Toasts /></>
    if (reading) return <><LazyReader id={reading} key={reading} /><Toasts /></>
    const catalog = path.startsWith('/library')
    return (
        <>
            <header class="top">
                <Link href="/" class="brand">Easybook</Link>
                <Tabs catalog={catalog} />
                <label class="button add"><Icon name="plus" /><span>Загрузить книгу</span>
                    <input type="file" multiple class="hidden-input" onChange={e => { uploadFiles(e.target.files); e.target.value = '' }} />
                </label>
            </header>
            {offline && <p class="offline" role="status">Нет связи. Открываются книги, которые вы уже читали на этом устройстве, а прогресс сохранится, когда связь вернётся.</p>}
            <main key={catalog} class={arrive ? 'arrive' : ''}>{catalog ? <Catalog /> : <Shelf />}</main>
            {dropping && <div class={`drop ${drag ? '' : 'leaving'}`} aria-hidden="true"><p>Отпустите, и книга встанет на полку</p></div>}
            <Toasts />
        </>
    )
}

render(<App />, document.getElementById('app'))
boot()
addEventListener('pagehide', () => flushProgress(true))
addEventListener('online', () => flushProgress().then(loadShelf).catch(() => {}))
document.addEventListener('visibilitychange', () => {
    if (document.hidden) flushProgress(true)
    else if (getState().user && !location.pathname.startsWith('/read/')) flushProgress().then(loadShelf).catch(() => {})
})
if ('serviceWorker' in navigator && import.meta.env.PROD) {
    navigator.serviceWorker.register('/sw.js')
    // Читалка нужна и без сети: подтягиваем её заранее, когда браузер свободен.
    addEventListener('load', () => setTimeout(() => import('./reader/Reader.jsx').catch(() => {}), 3000))
}
