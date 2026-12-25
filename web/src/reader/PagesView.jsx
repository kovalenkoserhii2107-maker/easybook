import { useEffect, useRef, useState } from 'preact/hooks'
import { THEMES } from './settings.js'

async function openPdf(blob) {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
    const worker = (await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')).default
    pdfjs.GlobalWorkerOptions.workerSrc = worker
    const doc = await pdfjs.getDocument({
        data: new Uint8Array(await blob.arrayBuffer()), isEvalSupported: false, verbosity: 0,
        cMapUrl: '/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: '/pdfjs/standard_fonts/', wasmUrl: '/pdfjs/wasm/',
    }).promise
    const pages = await Promise.all(Array.from({ length: doc.numPages }, (_, i) => doc.getPage(i + 1)))
    const sizes = pages.map(p => p.getViewport({ scale: 1 }))
    const outline = async items => (await Promise.all((items ?? []).map(async o => {
        try {
            const dest = typeof o.dest === 'string' ? await doc.getDestination(o.dest) : o.dest
            const page = typeof dest?.[0] === 'number' ? dest[0] : await doc.getPageIndex(dest[0])
            return { label: o.title, href: page, subitems: await outline(o.items) }
        } catch { return null }
    }))).filter(Boolean)
    return {
        count: doc.numPages, ratio: i => sizes[i].width / sizes[i].height, toc: await outline(await doc.getOutline().catch(() => [])), invert: true,
        async render(i, width) {
            const viewport = pages[i].getViewport({ scale: width / sizes[i].width })
            const canvas = document.createElement('canvas')
            canvas.width = Math.round(viewport.width)
            canvas.height = Math.round(viewport.height)
            const task = pages[i].render({ canvas, viewport })
            return { el: canvas, done: task.promise, cancel: () => task.cancel() }
        },
        close: () => doc.loadingTask.destroy(),
    }
}
async function openCbz(blob) {
    const { configure, ZipReader, BlobReader, BlobWriter } = await import('foliate-js/vendor/zip.js')
    configure({ useWebWorkers: false })
    const entries = (await new ZipReader(new BlobReader(blob)).getEntries()).sort((a, b) => a.filename < b.filename ? -1 : 1)
    const ratios = []
    const urls = []
    return {
        count: entries.length, toc: [], ratio: i => ratios[i] ?? ratios.find(Boolean) ?? 0.67,
        async render(i) {
            urls[i] ??= URL.createObjectURL(await entries[i].getData(new BlobWriter('image/*')))
            const img = new Image()
            img.src = urls[i]
            img.alt = `Страница ${i + 1}`
            await img.decode().catch(() => {})
            ratios[i] = img.naturalWidth / img.naturalHeight || 0.67
            return { el: img, done: Promise.resolve(), ratio: ratios[i], cancel() {} }
        },
        close: () => urls.forEach(u => u && URL.revokeObjectURL(u)),
    }
}

/** Страницы как в оригинале: PDF, сканы и комиксы. */
export function PagesView({ blob, ext, start, settings, onReady, onMove, onTap, onError }) {
    const host = useRef()
    const doc = useRef()
    const [count, setCount] = useState(0)
    const zoom = settings.zoom
    const move = useRef(onMove)
    move.current = onMove
    const place = useRef(null)

    const goPage = f => {
        const el = host.current?.children[0]?.children[Math.floor(f)]
        if (el) host.current.scrollTop = el.offsetTop + (f % 1) * el.offsetHeight - 8
    }
    const here = () => {
        const box = host.current, list = box.children[0].children
        const y = box.scrollTop + 9
        let a = 0, b = list.length - 1
        while (a < b) { const m = (a + b + 1) >> 1; list[m].offsetTop <= y ? a = m : b = m - 1 }
        return a + Math.min(0.999, Math.max(0, (y - list[a].offsetTop) / list[a].offsetHeight))
    }

    useEffect(() => {
        let dead = false
        ;(ext === 'pdf' ? openPdf : openCbz)(blob).then(d => {
            if (dead) return d.close()
            doc.current = d
            place.current = start?.position?.mode === 'pages' ? start.position.page : (start?.fraction ?? 0) * d.count
            place.current = Math.min(d.count - 0.001, Math.max(0, place.current))
            setCount(d.count)
        }).catch(e => { console.error(e); if (!dead) onError(e) })
        return () => { dead = true; doc.current?.close() }
    }, [blob])

    // Рисуем только страницы рядом с экраном.
    useEffect(() => {
        if (!count) return
        const d = doc.current, box = host.current, list = [...box.children[0].children]
        goPage(place.current)
        const live = new Map()
        const show = async (el, i) => {
            if (live.has(i)) return
            const job = { cancelled: false }
            live.set(i, job)
            const r = await d.render(i, el.clientWidth * Math.min(2, devicePixelRatio || 1)).catch(() => null)
            if (!r) return
            if (job.cancelled) { r.cancel(); r.done.catch(() => {}); return }
            job.cancel = r.cancel
            if (r.ratio) el.style.aspectRatio = r.ratio
            r.done.then(() => { if (!job.cancelled) el.replaceChildren(r.el) }, () => {})
        }
        const io = new IntersectionObserver(entries => entries.forEach(e => {
            const i = list.indexOf(e.target)
            if (e.isIntersecting) show(e.target, i)
            else if (live.has(i)) { const j = live.get(i); j.cancelled = true; j.cancel?.(); live.delete(i); e.target.replaceChildren() }
        }), { root: box, rootMargin: '120% 0px' })
        list.forEach(el => io.observe(el))
        let t
        const report = () => {
            const p = here()
            place.current = p
            const last = box.scrollTop + box.clientHeight >= box.scrollHeight - 4
            move.current({ position: { mode: 'pages', page: p, label: `Страница ${Math.floor(p) + 1} из ${count}` }, fraction: last ? 1 : p / count, href: d.toc.length ? currentHref(d.toc, Math.floor(p)) : null })
        }
        const onScroll = () => { clearTimeout(t); t = setTimeout(report, 150) }
        box.addEventListener('scroll', onScroll, { passive: true })
        const onResize = () => goPage(place.current)
        addEventListener('resize', onResize)
        const page = dir => box.scrollBy({ top: dir * box.clientHeight * 0.92, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
        onReady({ next: () => page(1), prev: () => page(-1), left: () => page(-1), right: () => page(1), goTo: t => goPage(typeof t === 'number' ? t : t?.page ?? 0), goToFraction: f => goPage(Math.min(count - 0.001, f * count)), toc: d.toc, excerpt: () => '', fixed: true })
        report()
        return () => { clearTimeout(t); io.disconnect(); box.removeEventListener('scroll', onScroll); removeEventListener('resize', onResize); live.forEach(j => { j.cancelled = true; j.cancel?.() }) }
    }, [count, zoom])

    const dark = THEMES[settings.theme].dark
    return (
        <div class={`pages ${dark && doc.current?.invert ? 'pages-dark' : ''}`} ref={host} tabIndex={-1} onClick={onTap}>
            <div style={{ '--zoom': zoom }}>{Array.from({ length: count }, (_, i) => <div class="page" key={i} style={{ aspectRatio: doc.current.ratio(i) }} />)}</div>
        </div>
    )
}
function currentHref(toc, page) {
    let best = null
    const walk = items => items.forEach(i => { if (i.href <= page && (best == null || i.href >= best)) best = i.href; walk(i.subitems ?? []) })
    walk(toc)
    return best
}
