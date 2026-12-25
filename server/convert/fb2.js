import { DOMParser } from 'linkedom'
import { SaxesParser } from 'saxes'
import { decodeText, textToChapters, detectEncoding } from './text.js'
import { buildEpub, ImageStore } from './epub-build.js'

const decode = buf => {
    // Объявленной кодировке верим, только если это не противоречит содержимому.
    const declared = /encoding\s*=\s*["']([\w-]+)["']/i.exec(buf.subarray(0, 200).toString('latin1'))?.[1]
    const detected = detectEncoding(buf)
    if (declared && !/^utf-?8$/i.test(declared) && detected !== 'utf-8' && !detected.startsWith('utf-16')) {
        try { return new TextDecoder(declared).decode(buf) } catch { /* неизвестное имя */ }
    }
    return decodeText(buf)
}

const wellFormed = xml => {
    let ok = true
    const p = new SaxesParser({ xmlns: true })
    p.on('error', () => { ok = false })
    try { p.write(xml).close() } catch { ok = false }
    return ok
}

const repair = xml => {
    let s = xml
        // eslint-disable-next-line no-control-regex
        .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
        .replace(/&(?!#\d+;|#x[\da-f]+;|amp;|lt;|gt;|quot;|apos;)/gi, '&amp;')
        .replace(/&amp;nbsp;/g, '\u00a0').replace(/&amp;(mdash|ndash|laquo|raquo|hellip);/g,
            (_, n) => ({ mdash: '—', ndash: '–', laquo: '«', raquo: '»', hellip: '…' })[n])
        .replace(/<(?![/!?]|[a-z])/gi, '&lt;')
    const root = /<FictionBook[^>]*>/i.exec(s)?.[0]
    if (root) {
        let fixed = root
        for (const [, prefix] of s.matchAll(/\s([a-z]+):href=/gi))
            if (!fixed.includes(`xmlns:${prefix}=`))
                fixed = fixed.replace(/>$/, ` xmlns:${prefix}="http://www.w3.org/1999/xlink">`)
        if (!/\sxmlns=/.test(fixed)) fixed = fixed.replace(/>$/, ' xmlns="http://www.gribuser.ru/xml/fictionbook/2.0">')
        s = s.replace(root, () => fixed)
    }
    return s
}

export function convertFb2(buf) {
    let xml = decode(buf).replace(/^\s*<\?xml[^>]*\?>/, '').trimStart()
    if (!wellFormed(xml)) xml = repair(xml)

    const head = /<description[\s>][\s\S]*?<\/description>/i.exec(xml)?.[0] ?? '<description/>'
    const doc = new DOMParser().parseFromString(head.replace(/\s[a-z]+:href=/gi, ' href='), 'text/xml')
    const info = doc.querySelector('title-info') ?? doc
    const text = (el, sel) => el?.querySelector(sel)?.textContent.replace(/\s+/g, ' ').trim() ?? ''
    const author = [...info.querySelectorAll('author')].map(a =>
        ['first-name', 'middle-name', 'last-name'].map(t => text(a, t)).filter(Boolean).join(' ') || text(a, 'nickname'))
        .filter(Boolean).join(', ')
    const meta = {
        title: text(info, 'book-title'),
        author,
        language: text(info, 'lang').toLowerCase().slice(0, 2).replace('ua', 'uk'),
        description: [...info.querySelectorAll('annotation p')].map(p => p.textContent.trim()).join('\n') || text(info, 'annotation'),
        subjects: [...info.querySelectorAll('genre')].map(g => g.textContent.trim()),
    }
    const binary = id => {
        const at = [...xml.matchAll(/<binary\s([^>]*)>/g)].find(m => m[1].includes(`"${id}"`) || m[1].includes(`'${id}'`))
        if (!at) return null
        const start = at.index + at[0].length
        return Buffer.from(xml.slice(start, xml.indexOf('<', start)), 'base64')
    }
    const coverId = info.querySelector('coverpage image')?.getAttribute('href')?.replace(/^#/, '')
    const cover = coverId ? binary(coverId) : null

    if (wellFormed(xml)) return { meta, cover, flow: { ext: 'fb2', data: Buffer.from(`<?xml version="1.0" encoding="utf-8"?>\n${xml}`) } }

    // Разметка безнадёжно сломана — спасаем хотя бы текст.
    const body = xml.slice(xml.search(/<body[\s>]/i)).replace(/<binary[\s\S]*/i, '')
        .replace(/<\/(p|v|subtitle|title)>/gi, '\n').replace(/<[^>]*>/g, '')
        .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')
    return {
        meta, cover, note: 'Разметка файла повреждена, поэтому сохранён только текст.',
        flow: { ext: 'epub', data: buildEpub({ ...meta, title: meta.title || 'Книга', chapters: textToChapters(body), images: new ImageStore() }) },
    }
}
