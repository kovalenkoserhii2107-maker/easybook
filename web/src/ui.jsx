import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { useApp, dismiss } from './api.js'
import { settle, useRibbon, useSheet, useSmoothHeight, useThumb } from './motion.js'

const I = {
    shelf: 'M4 20h16M6 20V6h3v14M11 20V4h3v16M16.2 20 15 8.300l2.900-.3L19.200 20',
    globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18',
    plus: 'M12 5v14M5 12h14', search: 'M10.500 4a6.500 6.500 0 1 0 0 13 6.500 6.500 0 0 0 0-13ZM15.500 15.500 20 20',
    back: 'M15 5l-7 7 7 7', close: 'M6 6l12 12M18 6 6 18', more: 'M5 12h.01M12 12h.01M19 12h.01',
    list: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01', mark: 'M7 4h10v16l-5-4.500L7 20Z',
    text: 'M3 18 8 6l5 12M4.700 14h6.600M15 18l3-8 3 8M16 15.500h4', down: 'M6 9l6 6 6-6', trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13',
    minus: 'M5 12h14', exit: 'M14 4h5v16h-5M4 12h11M11 8l4 4-4 4', save: 'M12 4v11M7.500 11 12 15.500 16.500 11M5 20h14',
}
export const Icon = ({ name, fill }) => (
    <svg class="icon" viewBox="0 0 24 24" aria-hidden="true" fill={fill ? 'currentColor' : 'none'} stroke="currentColor" stroke-width={name === 'more' ? 3 : 1.7} stroke-linecap="round" stroke-linejoin="round"><path d={I[name]} /></svg>
)

/** Выбор одного из нескольких: ползунок переезжает под нажатую кнопку. */
export function Segments({ label, value, options, onPick }) {
    const ref = useThumb('[aria-pressed="true"]')
    return (
        <div class="segments" role="group" aria-label={label} ref={ref}>
            {options.map(([k, v]) => <button type="button" key={k} aria-pressed={value === k} onClick={() => onPick(k)}>{v}</button>)}
        </div>
    )
}

/** `control` получает функцию, которая закрывает окно и ждёт, пока оно уйдёт с экрана. */
export function Dialog({ onClose, label, children, control }) {
    const ref = useRef()
    const leaving = useRef(null)
    const shut = () => leaving.current ??= (async () => {
        ref.current.classList.add('leaving')
        await settle(ref.current)
        if (ref.current?.open) ref.current.close()
    })()
    useImperativeHandle(control, () => shut, [])
    useSmoothHeight(ref)
    useSheet(ref, shut)
    useEffect(() => { const d = ref.current; d.showModal(); return () => d.open && d.close() }, [])
    return (
        <dialog ref={ref} class="dialog" aria-label={label} onClose={onClose} onCancel={e => { if (e.target === ref.current) { e.preventDefault(); shut() } }}
            onPointerDown={e => { if (e.target === ref.current) shut() }}>
            <span class="grab" aria-hidden="true" />
            <div class="dialog-body">
                <button class="icon-button dialog-close" onClick={shut} aria-label="Закрыть"><Icon name="close" /></button>
                {children}
            </div>
        </dialog>
    )
}

export function Toasts() {
    const { toasts } = useApp()
    return (
        <div class="toasts" role="status">
            {toasts.map(t => (
                <div class={`toast ${t.leaving ? 'leaving' : ''}`} key={t.id}>
                    <span>{t.text}</span>
                    {t.action && <button onClick={() => { dismiss(t.id); t.action.run() }}>{t.action.label}</button>}
                </div>
            ))}
        </div>
    )
}

const CLOTH = ['#125163', '#6b2d4f', '#3c5a2e', '#7a4a1c', '#34427a', '#7d2a2a', '#2f5d57', '#4b4660']
const hash = s => [...s].reduce((h, c) => (h * 31 + c.codePointAt(0)) >>> 0, 7)

/** Обложка с лентой-закладкой: длина ленты показывает, сколько прочитано. */
export function Cover({ book, progress, finished, size }) {
    const [broken, setBroken] = useState(false)
    const src = !broken && book.cover
    const p = finished ? 1 : progress ?? 0
    const id = book.shelfId ?? book.id
    const ribbon = useRibbon(id, p)
    const img = useRef()
    // Обложка проявляется, когда загрузилась. Уже загруженная видна сразу.
    useLayoutEffect(() => { if (img.current && !img.current.complete) img.current.classList.add('wait') }, [src])
    return (
        <span class={`cover ${size ?? ''}`} data-cover={id} style={{ '--ratio': src ? Math.min(1.1, Math.max(0.5, book.coverRatio ?? 0.67)) : 0.67 }}>
            {src
                ? <img ref={img} src={src} alt="" loading="lazy" decoding="async" onLoad={e => e.target.classList.remove('wait')} onError={() => setBroken(true)} />
                : <span class="cloth" style={{ background: CLOTH[hash(book.title) % CLOTH.length] }}><b style={{ '--fit': fit(book.title) }}>{book.title}</b><i>{book.author}</i></span>}
            {p > 0 && <span class="ribbon" ref={ribbon} style={{ '--read': p }} />}
        </span>
    )
}

export const percent = f => `${f > 0 && f < 0.01 ? '<1' : Math.floor(f * 100 + 0.0001)} %`
// Длинное слово должно поместиться на обложке целиком.
const fit = title => Math.max(.6, Math.min(1, 10.5 / Math.max(...title.split(/[\s-]+/).map(w => w.length))))

export const LANGS = { uk: 'Украинский', ru: 'Русский', en: 'Английский', pl: 'Польский', de: 'Немецкий', fr: 'Французский', es: 'Испанский', it: 'Итальянский', pt: 'Португальский', nl: 'Нидерландский', fi: 'Финский', hu: 'Венгерский', el: 'Греческий', la: 'Латинский', eo: 'Эсперанто', zh: 'Китайский' }

export const go = (path, replace) => {
    history[replace ? 'replaceState' : 'pushState']({ inner: true }, '', path)
    dispatchEvent(new PopStateEvent('popstate'))
}
export const Link = ({ href, children, ...p }) => (
    <a href={href} {...p} onClick={e => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; e.preventDefault(); go(href) }}>{children}</a>
)
