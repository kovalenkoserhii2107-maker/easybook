import { useEffect, useLayoutEffect, useRef } from 'preact/hooks'
import { makeBook } from 'foliate-js/view.js'
import { calm } from '../motion.js'
import { bookCss, MARGINS, THEMES } from './settings.js'

const labelOf = x => typeof x === 'string' ? x : x ? Object.values(x)[0] : ''

const named = items => items.map(t => ({ ...t, label: labelOf(t.label).trim(), subitems: named(t.subitems ?? []) })).filter(t => t.label || t.subitems.length)

/** Текст книги, разложенный по страницам под размер экрана. */
export function FlowView({ blob, ext, start, settings, onReady, onMove, onTap, onImage, onError }) {
    const host = useRef()
    const view = useRef()
    const props = useRef({})
    props.current = { settings, onMove, onTap, onImage }

    const layout = () => {
        const r = view.current?.renderer
        if (!r) return
        const s = props.current.settings
        if (view.current.isFixedLayout) return
        const m = MARGINS[s.margins], phone = innerWidth < 600
        r.setAttribute('flow', s.flow)
        r.setAttribute('gap', `${phone ? m.gap * 1.3 : m.gap}%`)
        r.setAttribute('max-inline-size', `${Math.round(m.width * Math.max(0.85, s.size / 20))}px`)
        r.setAttribute('margin', phone ? '44px' : '56px')
        r.setAttribute('max-column-count', '2')
        r.toggleAttribute('animated', !calm())
        r.setStyles?.(bookCss(s))
    }

    useEffect(() => {
        let dead = false
        const el = document.createElement('foliate-view')
        const press = { moved: false }
        // Пока страница переворачивается, движок не слышит новых нажатий. Одно запоминаем, чтобы быстрое листание не терялось.
        let turning = false, queued = null
        const turn = async way => {
            if (turning) { queued = way; return }
            turning = true
            try { await el[way]() } catch (e) { console.warn(e) }
            turning = false
            const more = queued
            queued = null
            if (more && !dead) turn(more)
        }
        const nav = {
            next: () => turn('next'), prev: () => turn('prev'), left: () => turn('goLeft'), right: () => turn('goRight'),
            goTo: t => el.goTo(t), goToFraction: f => el.goToFraction(f), toc: [],
            search: q => el.search({ query: q }), clearSearch: () => el.clearSearch(),
            excerpt: () => el.lastLocation?.range?.toString().replace(/\s+/g, ' ').trim().slice(0, 160) ?? '',
        }
        const click = (e, x) => {
            if (e.defaultPrevented || e.target.closest?.('a[href]')) return
            if (el.renderer.getContents?.().some(c => c.doc?.getSelection()?.toString())) return
            const img = e.target.closest?.('img, svg image')
            if (img) return props.current.onImage(img.currentSrc || img.src || img.href?.baseVal, img.alt)
            const w = innerWidth
            const zone = props.current.settings.flow === 'scrolled' && !el.isFixedLayout ? 'middle' : x < w * 0.27 ? 'left' : x > w * 0.73 ? 'right' : 'middle'
            zone === 'left' ? turn('goLeft') : zone === 'right' ? turn('goRight') : props.current.onTap()
        }
        let wheelAt = 0
        const atEnd = () => el.renderer.viewSize - el.renderer.end <= 4
        const wheel = e => {
            const { flow } = props.current.settings
            const now = Date.now()
            if (now - wheelAt < 350 || Math.abs(e.deltaY) < 8) return
            if (flow === 'paginated') { wheelAt = now; e.deltaY > 0 ? el.next() : el.prev() }
            else if (e.deltaY > 0 && atEnd()) { wheelAt = now + 400; el.next() }
            else if (e.deltaY < 0 && el.renderer.start <= 0) { wheelAt = now + 400; el.prev() }
        }
        el.addEventListener('load', ({ detail: { doc } }) => {
            doc.addEventListener('click', e => click(e, e.clientX + (doc.defaultView.frameElement?.getBoundingClientRect().left ?? 0)))
            doc.addEventListener('keydown', e => dispatchEvent(new KeyboardEvent('keydown', { key: e.key, shiftKey: e.shiftKey })))
            doc.addEventListener('wheel', wheel, { passive: true })
            // В режиме прокрутки глава кончается — тянем дальше, и открывается следующая.
            doc.addEventListener('touchstart', e => { press.y = e.touches[0]?.screenY; press.end = atEnd(); press.top = el.renderer.start <= 0 }, { passive: true })
            doc.addEventListener('touchend', e => {
                if (props.current.settings.flow !== 'scrolled' || el.isFixedLayout) return
                const d = press.y - e.changedTouches[0].screenY
                if (press.end && d > 60) el.next()
                else if (press.top && d < -90) el.prev()
            }, { passive: true })
        })
        el.addEventListener('click', e => click(e, e.clientX))
        el.addEventListener('wheel', wheel, { passive: true })
        el.addEventListener('external-link', e => { if (!/^(https?|mailto):/i.test(e.detail.href)) e.preventDefault() })
        el.addEventListener('relocate', ({ detail: d }) => {
            // Пока страница не разложена, движок ещё не знает места.
            if (dead || !Number.isFinite(d.fraction ?? 0)) return
            props.current.onMove({ position: { mode: 'flow', cfi: d.cfi, label: labelOf(d.tocItem?.label).trim() || undefined }, fraction: Math.min(1, Math.max(0, d.fraction ?? 0)), href: d.tocItem?.href, minutes: d.time?.total })
        })
        ;(async () => {
            const book = await makeBook(new File([blob], `book.${ext}`))
            if (dead) return
            // В FB2 картинки лежат прямо в тексте. Процент прочитанного считаем только по словам,
            // иначе одна обложка «весит» как полкниги.
            if (ext === 'fb2') for (const s of book.sections) s.size = Math.max(200, new TextEncoder().encode(s.createDocument().body?.textContent ?? '').length)
            host.current.append(el)
            await el.open(book)
            if (dead) return
            view.current = el
            layout()
            nav.toc = named(book.toc ?? [])
            nav.fixed = el.isFixedLayout
            const cfi = start?.position?.mode === 'flow' && start.position.cfi
            // Если сохранённое место не нашлось, открываем по проценту.
            if (cfi) await el.init({ lastLocation: cfi }).catch(e => console.warn(e))
            if (!cfi || !el.lastLocation) {
                if (start?.fraction > 0) await el.goToFraction(start.fraction)
                else await el.init({ showTextStart: false })
            }
            if (!dead) onReady(nav)
        })().catch(e => { console.error(e); if (!dead) onError(e) })
        addEventListener('resize', layout)
        return () => { dead = true; removeEventListener('resize', layout); try { el.close() } catch { /* не успела открыться */ } el.remove(); view.current = null }
    }, [blob])

    useLayoutEffect(layout, [settings])
    return <div class="flow" ref={host} style={{ background: THEMES[settings.theme].bg }} />
}
