import '@fontsource-variable/geologica/wght.css'
import './style.css'
import { render } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import { boot, flushProgress, loadShelf, useApp, getState } from './api.js'
import { Toasts, Icon, Link } from './ui.jsx'
import { Login } from './Login.jsx'
import { Shelf } from './Shelf.jsx'
import { Catalog } from './Catalog.jsx'
import { uploadFiles } from './upload.js'

function LazyReader({ id }) {
    const [View, setView] = useState(null)
    const [failed, setFailed] = useState(false)
    useEffect(() => { import('./reader/Reader.jsx').then(m => setView(() => m.Reader), () => setFailed(true)) }, [])
    if (failed) return <p class="center">Читалка не загрузилась. Проверьте интернет и обновите страницу.</p>
    return View ? <View id={id} key={id} /> : <div class="center" role="status">Открываем книгу…</div>
}

function App() {
    const { user, offline } = useApp()
    const [path, setPath] = useState(location.pathname)
    const [drag, setDrag] = useState(false)
    useEffect(() => {
        const on = () => { setPath(location.pathname); if (!location.pathname.startsWith('/read/')) window.scrollTo(0, 0) }
        addEventListener('popstate', on)
        return () => removeEventListener('popstate', on)
    }, [])
    const reading = /^\/read\/([\w-]+)/.exec(path)?.[1]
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
    if (reading) return <><LazyReader id={reading} /><Toasts /></>
    const catalog = path.startsWith('/library')
    return (
        <>
            <header class="top">
                <Link href="/" class="brand">Easybook</Link>
                <nav class="tabs" aria-label="Разделы">
                    <Link href="/" aria-current={!catalog ? 'page' : undefined}><Icon name="shelf" />Полка</Link>
                    <Link href="/library" aria-current={catalog ? 'page' : undefined}><Icon name="globe" />Библиотеки</Link>
                </nav>
                <label class="button add"><Icon name="plus" /><span>Загрузить книгу</span>
                    <input type="file" multiple class="hidden-input" onChange={e => { uploadFiles(e.target.files); e.target.value = '' }} />
                </label>
            </header>
            {offline && <p class="offline" role="status">Нет связи. Открываются книги, которые вы уже читали на этом устройстве, а прогресс сохранится, когда связь вернётся.</p>}
            <main>{catalog ? <Catalog /> : <Shelf />}</main>
            {drag && <div class="drop" aria-hidden="true"><p>Отпустите, и книга встанет на полку</p></div>}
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
