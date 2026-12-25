import { parseHTML } from 'linkedom'
import { escapeXml, looksLikeHeading } from './text.js'
import { sniffImage } from './epub-build.js'

const KEEP = new Set('p h1 h2 h3 h4 h5 h6 ul ol li dl dt dd blockquote pre code em strong i b u s sub sup small mark table thead tbody tfoot tr td th caption figure figcaption hr br a img section article aside span div cite q abbr kbd samp var time ruby rt rp del ins'.split(' '))
const DROP = new Set('script style head title meta link noscript template iframe object embed form input button select textarea nav canvas audio video svg math'.split(' '))
const VOID = new Set(['br', 'hr', 'img'])
const BLOCK = new Set('p h1 h2 h3 h4 h5 h6 ul ol dl blockquote pre table figure hr section article aside div'.split(' '))
const ALLOWED_ATTR = { a: ['href'], td: ['colspan', 'rowspan'], th: ['colspan', 'rowspan'], ol: ['start'] }

/** Любой HTML → чистый XHTML: без скриптов, чужих стилей и внешних ресурсов. */
export function serialize(node, ctx) {
    if (node.nodeType === 3) return escapeXml(node.data)
    if (node.nodeType !== 1) return ''
    const tag = node.localName.toLowerCase()
    if (DROP.has(tag)) return ''
    const inner = () => [...node.childNodes].map(n => serialize(n, ctx)).join('')
    if (!KEEP.has(tag)) return inner()
    if (tag === 'img') {
        const src = ctx.image?.(node.getAttribute('src') ?? '')
        return src ? `<img src="${escapeXml(src)}" alt="${escapeXml(node.getAttribute('alt') ?? '')}"/>` : ''
    }
    let attrs = ''
    const id = node.getAttribute('id')
    if (id && /^[\p{L}_][\w\p{L}.-]*$/u.test(id) && !ctx.ids.has(id)) {
        ctx.ids.add(id)
        attrs += ` id="${escapeXml(id)}"`
    }
    for (const a of ALLOWED_ATTR[tag] ?? []) {
        const v = node.getAttribute(a)
        if (v == null) continue
        if (a === 'href' && !/^(https?:|mailto:|#)/i.test(v)) continue
        if (a !== 'href' && !/^\d+$/.test(v)) continue
        attrs += ` ${a}="${escapeXml(v)}"`
    }
    if (VOID.has(tag)) return `<${tag}${attrs}/>`
    return `<${tag}${attrs}>${inner()}</${tag}>`
}

/** HTML → главы. Делим по заголовкам верхнего из встретившихся уровней. */
export function htmlToChapters(html, { images, resolve, fallbackTitle }) {
    const { document } = parseHTML(/<body[\s>]/i.test(html) ? html : `<!doctype html><html><head></head><body>${html}</body></html>`)
    const image = src => {
        const m = /^data:[^,]*;base64,(.*)$/s.exec(src)
        const data = m ? Buffer.from(m[1], 'base64') : resolve?.(src)
        return data ? images.add(data, sniffImage(data)) : null
    }
    const ctx = { ids: new Set(), image }

    // Спускаемся в единственную обёртку (<div id="content">…), чтобы увидеть заголовки.
    const blocks = []
    const collect = el => {
        for (const n of el.childNodes) {
            const tag = n.localName?.toLowerCase()
            const wraps = n.nodeType === 1 && ['div', 'section', 'article', 'main', 'center', 'body'].includes(tag)
            if (wraps && [...n.children].some(c => BLOCK.has(c.localName.toLowerCase()))) collect(n)
            else blocks.push(n)
        }
    }
    collect(document.body)

    const level = n => n.nodeType === 1 && /^h[1-6]$/i.test(n.localName) ? Number(n.localName[1]) : 0
    const counts = new Map()
    for (const b of blocks) if (level(b)) counts.set(level(b), (counts.get(level(b)) ?? 0) + 1)
    const levels = [...counts.keys()].sort()
    // Один-два h1 — это обычно название книги, главы лежат уровнем ниже.
    let seen = 0
    const split = levels.find(l => (seen += counts.get(l)) >= 3) ?? levels.slice(0, 2).at(-1)
    const pseudo = !levels.length

    const chapters = []
    let cur = null
    let run = ''
    const closeRun = () => {
        if (run.trim()) cur.html.push(`<p>${run.trim()}</p>`)
        run = ''
    }
    const start = title => { if (cur) closeRun(); chapters.push(cur = { title, html: [], sub: [] }) }
    for (const b of blocks) {
        const lv = level(b)
        const text = b.textContent.replace(/\s+/g, ' ').trim()
        const isBlock = b.nodeType === 1 && BLOCK.has(b.localName.toLowerCase())
        if ((lv && lv <= split && text) || (pseudo && isBlock && looksLikeHeading(text))) {
            start(text)
            cur.titled = true
            cur.html.push(pseudo ? `<h2>${escapeXml(text)}</h2>` : serialize(b, ctx))
            continue
        }
        if (!cur) start(document.title?.trim() || fallbackTitle)
        const out = serialize(b, ctx)
        if (!isBlock) { run += out; continue }
        closeRun()
        if (lv && lv === split + 1 && text) {
            const id = `s${chapters.length}-${cur.sub.length + 1}`
            cur.sub.push({ title: text, id })
            cur.html.push(`<div id="${id}">${out}</div>`)
        } else if (out.replace(/<(?!img|hr)[^>]*>/g, '').trim()) cur.html.push(out)
    }
    if (cur) closeRun()
    // Ссылки на сноски должны работать и после деления на главы.
    const where = new Map()
    const out = chapters.map(c => ({ ...c, html: c.html.join('\n') })).filter(c => c.html.trim())
    out.forEach((c, i) => { for (const m of c.html.matchAll(/ id="([^"]+)"/g)) where.set(m[1], i) })
    out.forEach((c, i) => {
        c.html = c.html.replace(/<a([^>]*) href="#([^"]*)"/g, (_, a, id) => {
            const t = where.get(id)
            return t == null ? `<a${a}` : `<a${a} href="${t === i ? '' : `c${t + 1}.xhtml`}#${id}"`
        })
    })
    return { chapters: out, title: document.title?.trim() || (counts.get(1) === 1 ? blocks.find(b => level(b) === 1).textContent.trim() : '') }
}
