import { useLayoutEffect, useRef, useState } from 'preact/hooks'

/** Человек попросил систему не двигать лишнего. */
export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches
export const tick = () => new Promise(r => setTimeout(r))
const root = document.documentElement
/** Кривые пружин описаны в style.css, чтобы CSS и скрипт двигали всё одинаково. */
const spring = name => getComputedStyle(root).getPropertyValue(name).trim() || 'ease-out'
const animate = (el, frames, opts) => el.animate(frames, { duration: 420, easing: spring('--spring'), ...opts })

/** Дождаться, пока закончатся запущенные переходы элемента. */
export const settle = el => Promise.race([
    Promise.allSettled(el.getAnimations().map(a => a.finished)), new Promise(r => setTimeout(r, 600)),
])

/** Запомненное значение живёт ещё немного после исчезновения, чтобы успеть красиво уйти. */
export function useLinger(value, ms = 340) {
    const [kept, setKept] = useState(value)
    useLayoutEffect(() => {
        if (value != null) return setKept(value)
        const t = setTimeout(() => setKept(null), calm() ? 0 : ms)
        return () => clearTimeout(t)
    }, [value])
    return value ?? kept
}

// Последнее нажатие: по нему понятно, какую из одинаковых обложек открыли.
let touched
addEventListener('pointerdown', e => { touched = e.target }, { capture: true, passive: true })

export function coverOf(id) {
    const all = [...document.querySelectorAll(`[data-cover="${CSS.escape(id)}"]`)]
    const seen = all.filter(el => { const r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth })
    return seen.find(el => el.closest('dialog')) ?? seen.find(el => touched?.isConnected && el.closest('.cell, .current')?.contains(touched)) ?? seen[0]
}

/** Перелёт книги между полкой и чтением. Где браузер так не умеет, экран просто сменится. */
export function fly(from, update, to, kind = '') {
    if (!document.startViewTransition || calm() || document.hidden) return update()
    const name = (el, v) => { if (el) el.style.viewTransitionName = v }
    const a = from?.()
    let b
    name(a, 'book')
    root.dataset.fly = kind
    const t = document.startViewTransition(async () => {
        await update()
        name(a, '')
        name(b = to?.(), 'book')
    })
    t.ready.catch(() => {})
    t.updateCallbackDone.catch(e => console.error(e))
    t.finished.catch(() => {}).then(() => name(b, ''))
}
/** Мягкая смена всего экрана, например фона страницы. */
export const dissolve = update => fly(null, async () => { update(); await tick() })

/** Ползунок под выбранной кнопкой: передаёт её место в --x и --w. */
export function useThumb(selector) {
    const ref = useRef()
    const place = () => {
        const box = ref.current, on = box?.querySelector(selector)
        if (!box) return
        box.classList.toggle('no-thumb', !on)
        if (!on?.offsetWidth) return
        box.style.setProperty('--x', `${on.offsetLeft}px`)
        box.style.setProperty('--w', `${on.offsetWidth}px`)
        // Первый раз ползунок просто стоит на месте, без разбега от края.
        if (!box.classList.contains('live')) requestAnimationFrame(() => requestAnimationFrame(() => box.classList.add('live')))
    }
    useLayoutEffect(place)
    useLayoutEffect(() => {
        const o = new ResizeObserver(place)
        o.observe(ref.current)
        for (const el of ref.current.children) o.observe(el)
        return () => o.disconnect()
    }, [])
    return ref
}

/** Книги сами переезжают на новые места, когда меняется порядок или фильтр. */
export function useGlide(ref) {
    const seen = useRef(null)
    useLayoutEffect(() => {
        const box = ref.current
        if (!box) { seen.current = null; return }
        const old = seen.current, width = box.clientWidth, top = box.getBoundingClientRect().top
        const now = new Map()
        const jobs = []
        for (const el of box.children) {
            const key = el.dataset.key, x = el.offsetLeft, y = el.offsetTop
            now.set(key, { x, y })
            if (!old || old.width !== width || calm()) continue
            const was = old.now.get(key)
            const near = v => top + v > -400 && top + v < innerHeight + 200
            if (!near(y) && !(was && near(was.y))) continue
            if (!was) { jobs.push([el, 'new']); continue }
            if (was.x === x && was.y === y) continue
            // Книга могла ещё ехать: продолжаем с того места, где она сейчас.
            const [cx = 0, cy = 0] = (getComputedStyle(el).translate.match(/-?[\d.]+(?=px)/g) ?? []).map(Number)
            jobs.push([el, was.x - x + cx, was.y - y + cy])
        }
        for (const [el, dx, dy] of jobs) {
            if (dx === 'new') {
                if (el.dataset.fresh) animate(el, [{ opacity: 0, translate: '0 -28px' }, { opacity: 1, offset: 0.3 }, { translate: '0 0' }], { duration: 560, easing: spring('--spring-bounce') })
                else animate(el, [{ opacity: 0, scale: 0.92 }, { opacity: 1, scale: 1 }], { duration: 300 })
                continue
            }
            el.glide?.cancel()
            el.glide = animate(el, [{ translate: `${dx}px ${dy}px` }, { translate: '0 0' }], { duration: 460 })
        }
        seen.current = { now, width }
    })
}

/** Лента-закладка дорастает до нового места после чтения. */
const ribbons = new Map()
export function useRibbon(id, read) {
    const ref = useRef()
    useLayoutEffect(() => {
        const was = ribbons.get(id)
        if (ref.current && was != null && read > was && !calm()) animate(ref.current, [{ '--read': was }, { '--read': read }], { duration: 700, delay: 380, fill: 'backwards' })
        // Одна книга может стоять на экране дважды, поэтому запоминаем чуть позже.
        const t = setTimeout(() => ribbons.set(id, read))
        return () => clearTimeout(t)
    }, [id, read])
    return ref
}

/** Состояние, смена которого проявляет новое содержимое. При первом показе ничего не мигает. */
export function useSwap(initial) {
    const [s, set] = useState({ value: initial, swap: '' })
    return [s.value, value => set({ value, swap: 'swap' }), s.swap]
}

/** Плавная высота окна, когда меняется его содержимое. */
export function useSmoothHeight(ref) {
    const last = useRef(0)
    useLayoutEffect(() => {
        const el = ref.current
        if (!el?.offsetHeight) return
        const from = el.grow?.playState === 'running' ? el.offsetHeight : last.current
        el.grow?.cancel()
        const to = last.current = el.offsetHeight
        if (from && Math.abs(from - to) > 6 && !calm()) el.grow = animate(el, [{ height: `${from}px` }, { height: `${to}px` }], { duration: 380 })
    })
}

/** Шторку на телефоне можно стянуть вниз пальцем. */
export function useSheet(ref, onDismiss) {
    const done = useRef()
    done.current = onDismiss
    useLayoutEffect(() => {
        const el = ref.current
        let g = null
        const start = e => {
            g = null
            if (e.touches.length > 1 || !matchMedia('(max-width: 700px)').matches || e.target.closest('input, select, textarea')) return
            const t = e.touches[0]
            g = { x: t.clientX, y: t.clientY, last: t.clientY, at: e.timeStamp, v: 0, on: false, scroller: e.target.closest('.panel-scroll') ?? el }
        }
        const move = e => {
            if (!g) return
            const t = e.touches[0], dy = t.clientY - g.y
            if (!g.on) {
                if (dy <= 0 || Math.abs(t.clientX - g.x) > dy || g.scroller.scrollTop > 0) { g = null; return }
                g.on = true
                el.style.transition = 'none'
            }
            if (e.cancelable) e.preventDefault()
            g.v = 0.6 * (t.clientY - g.last) / Math.max(1, e.timeStamp - g.at) + 0.4 * g.v
            g.last = t.clientY; g.at = e.timeStamp
            const pull = Math.max(0, dy)
            el.style.translate = `0 ${pull}px`
            el.style.setProperty('--pull', Math.min(1, pull / el.offsetHeight))
        }
        const end = e => {
            if (!g?.on) { g = null; return }
            const pulled = g.last - g.y
            const away = e.type === 'touchend' && (pulled > el.offsetHeight * 0.33 || (g.v > 0.5 && pulled > 24 && e.timeStamp - g.at < 80))
            g = null
            el.style.transition = ''
            if (away) return done.current()
            el.style.translate = ''
            el.style.removeProperty('--pull')
        }
        el.addEventListener('touchstart', start, { passive: true })
        el.addEventListener('touchmove', move, { passive: false })
        el.addEventListener('touchend', end)
        el.addEventListener('touchcancel', end)
        return () => { for (const [k, f] of [['touchstart', start], ['touchmove', move], ['touchend', end], ['touchcancel', end]]) el.removeEventListener(k, f) }
    }, [])
}
