import { DOMParser } from 'linkedom'
import { strFromU8 } from 'fflate'
import { unzip, UserError } from './zip.js'
import { escapeXml } from './text.js'

export function odtToHtml(buf, images) {
    const files = unzip(buf, n => n === 'content.xml' || n === 'meta.xml' || n === 'styles.xml' || n.startsWith('Pictures/'))
    if (!files['content.xml']) throw new UserError('Это повреждённый документ OpenDocument.')
    const parse = n => files[n] ? new DOMParser().parseFromString(strFromU8(files[n]), 'text/xml') : null
    const doc = parse('content.xml')
    const styles = new Map()
    for (const d of [parse('styles.xml'), doc]) for (const s of d?.getElementsByTagName('style:style') ?? []) {
        const t = s.getElementsByTagName('style:text-properties')[0]
        const pos = t?.getAttribute('style:text-position') ?? ''
        styles.set(s.getAttribute('style:name'), {
            b: t?.getAttribute('fo:font-weight') === 'bold', i: t?.getAttribute('fo:font-style') === 'italic',
            sup: pos.startsWith('super'), sub: pos.startsWith('sub'),
        })
    }
    const kids = n => [...n.childNodes].map(render).join('')
    const render = n => {
        if (n.nodeType === 3) return escapeXml(n.data)
        if (n.nodeType !== 1) return ''
        switch (n.nodeName) {
            case 'text:h': { const l = Math.min(6, Number(n.getAttribute('text:outline-level')) || 1); return `<h${l}>${kids(n)}</h${l}>` }
            case 'text:p': {
                const inner = kids(n)
                return inner.trim() ? `<p>${inner}</p>` : ''
            }
            case 'text:span': {
                const s = styles.get(n.getAttribute('text:style-name'))
                let h = kids(n)
                if (s?.sup) h = `<sup>${h}</sup>`
                if (s?.sub) h = `<sub>${h}</sub>`
                if (s?.i) h = `<em>${h}</em>`
                if (s?.b) h = `<strong>${h}</strong>`
                return h
            }
            case 'text:s': return ' '.repeat(Math.min(20, Number(n.getAttribute('text:c')) || 1))
            case 'text:tab': return ' '
            case 'text:line-break': return '<br/>'
            case 'text:list': return `<ul>${kids(n)}</ul>`
            case 'text:list-item': return `<li>${kids(n)}</li>`
            case 'table:table': return `<table>${kids(n)}</table>`
            case 'table:table-row': return `<tr>${kids(n)}</tr>`
            case 'table:table-cell': return `<td>${kids(n)}</td>`
            case 'text:note': return `<small> [${n.getElementsByTagName('text:note-body')[0]?.textContent.trim() ?? ''}]</small>`
            case 'text:a': return `<a href="${escapeXml(n.getAttribute('xlink:href') ?? '')}">${kids(n)}</a>`
            case 'draw:image': {
                const data = files[(n.getAttribute('xlink:href') ?? '').replace(/^\.\//, '')]
                const name = data ? images.add(Buffer.from(data)) : null
                return name ? `<img src="${name}"/>` : ''
            }
            case 'text:table-of-content': case 'text:sequence-decls': case 'office:annotation': case 'text:tracked-changes': return ''
            default: return kids(n)
        }
    }
    const meta = parse('meta.xml')
    const m = t => meta?.getElementsByTagName(t)[0]?.textContent.trim() ?? ''
    return {
        html: kids(doc.getElementsByTagName('office:text')[0] ?? doc.documentElement),
        meta: { title: m('dc:title'), author: m('meta:initial-creator') || m('dc:creator') },
    }
}
