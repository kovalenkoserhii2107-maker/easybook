import { escapeXml } from './text.js'

const CHARSET = { 204: 'windows-1251', 238: 'windows-1250', 161: 'windows-1253', 162: 'windows-1254', 186: 'windows-1257', 0: null }
const SKIP = new Set('fonttbl colortbl stylesheet header headerl headerr headerf footer footerl footerr footerf info filetbl listtable listoverridetable revtbl themedata colorschememapping datastore latentstyles xmlnstbl rsidtbl generator fldinst nonshppict bkmkstart bkmkend object'.split(' '))
const SYMBOL = { emdash: '—', endash: '–', lquote: '‘', rquote: '’', ldblquote: '“', rdblquote: '”', bullet: '•', tab: '\t', '~': '\u00a0', _: '\u2011', '-': '\u00ad', emspace: '\u2003', enspace: '\u2002' }

/** RTF → HTML: абзацы, начертания, заголовки, кодировки шрифтов и картинки. */
export function rtfToHtml(buf, images) {
    const src = buf.toString('latin1')
    const ansi = /\\ansicpg(\d+)/.exec(src)?.[1] ?? '1252'
    const decoders = new Map()
    const decoder = name => {
        if (!decoders.has(name)) {
            let d
            try { d = new TextDecoder(name) } catch { d = new TextDecoder('windows-1252') }
            decoders.set(name, d)
        }
        return decoders.get(name)
    }
    const fontCp = new Map()
    for (const m of src.matchAll(/\{\\f(\d+)[^{}]*?\\fcharset(\d+)/g)) fontCp.set(m[1], CHARSET[m[2]])
    const field = name => {
        // Юникодный вариант (\ud) LibreOffice пишет рядом с обычным, вторым.
        const m = [...src.slice(0, 200_000).matchAll(new RegExp(`\\{\\\\${name} ([^{}]*)\\}`, 'g'))].sort((a, b) => /\\u\d/.test(b[1]) - /\\u\d/.test(a[1]))[0]
        if (!m) return ''
        return m[1].replace(/\\u(-?\d+)\s?(\\'..|\?)?/g, (_, n) => String.fromCharCode(Number(n) & 0xffff))
            .replace(/(\\'[\da-f]{2})+/gi, s => decoder(`windows-${ansi}`).decode(Buffer.from(s.replace(/\\'/g, ''), 'hex')))
            .replace(/\\[a-z]+-?\d* ?/g, '').trim()
    }

    let out = '', para = '', bytes = []
    let st = { b: false, i: false, sup: false, sub: false, cp: `windows-${ansi}`, uc: 1, skip: false, level: 0, pict: null }
    const stack = []
    const flushBytes = () => {
        if (!bytes.length) return
        const t = decoder(st.cp).decode(Uint8Array.from(bytes))
        bytes = []
        text(t)
    }
    const text = t => {
        if (st.skip || st.pict) return
        let s = escapeXml(t)
        if (st.sup) s = `<sup>${s}</sup>`
        if (st.sub) s = `<sub>${s}</sub>`
        if (st.i) s = `<em>${s}</em>`
        if (st.b) s = `<strong>${s}</strong>`
        para += s
    }
    const endPara = () => {
        flushBytes()
        const s = para.replace(/<\/(em|strong)><\1>/g, '')
        if (s.replace(/<(?!img)[^>]*>/g, '').trim()) out += st.level ? `<h${st.level}>${s.replace(/<\/?strong>/g, '')}</h${st.level}>\n` : `<p>${s}</p>\n`
        para = ''
    }
    const endPict = p => {
        const data = p.bin ?? Buffer.from(p.hex, 'hex')
        const name = p.type && data.length ? images.add(data, p.type) : null
        if (name) para += `<img src="${name}"/>`
    }

    let skipChars = 0
    for (let i = 0; i < src.length;) {
        const ch = src[i]
        if (ch === '{') { flushBytes(); stack.push({ ...st }); i++; continue }
        if (ch === '}') {
            flushBytes()
            const prev = stack.pop()
            if (st.pict && !prev?.pict) endPict(st.pict)
            if (prev) st = { ...prev, level: st.level }
            i++; continue
        }
        if (ch === '\r' || ch === '\n') { i++; continue }
        if (ch !== '\\') {
            if (st.pict) st.pict.hex += !st.skip && /[\da-f]/i.test(ch) ? ch : ''
            else if (skipChars > 0) skipChars--
            else if (!st.skip) bytes.push(src.charCodeAt(i))
            i++; continue
        }
        const next = src[i + 1]
        if (next === "'") {
            if (skipChars > 0) skipChars--
            else if (!st.skip) bytes.push(parseInt(src.slice(i + 2, i + 4), 16) || 32)
            i += 4; continue
        }
        if (next === '*') { st.skip = true; i += 2; continue }
        if ('\\{}'.includes(next)) { if (!st.skip) bytes.push(next.charCodeAt(0)); i += 2; continue }
        const m = /^\\([a-z]+)(-?\d+)? ?/i.exec(src.slice(i, i + 48))
        if (!m) { flushBytes(); if (SYMBOL[next]) text(SYMBOL[next]); else if (next === '\n' || next === '\r') endPara(); i += 2; continue }
        i += m[0].length
        const [, word, arg] = m
        const on = arg !== '0'
        if (word === 'u') {
            flushBytes()
            text(String.fromCharCode(Number(arg) & 0xffff))
            skipChars = st.uc
            continue
        }
        skipChars = 0
        if (word === 'bin') {
            const n = Number(arg) || 0
            if (st.pict) st.pict.bin = buf.subarray(i, i + n)
            i += n; continue
        }
        flushBytes()
        if (word === 'shppict') st.skip = false
        else if (SKIP.has(word)) st.skip = true
        else if (word === 'pict') { if (!st.skip) st.pict = { hex: '', type: null, bin: null } }
        else if (word === 'pngblip') { if (st.pict) st.pict.type = 'image/png' }
        else if (word === 'jpegblip') { if (st.pict) st.pict.type = 'image/jpeg' }
        else if (st.skip) continue
        else if (word === 'par' || word === 'sect' || word === 'page' || word === 'row') endPara()
        else if (word === 'line') para += '<br/>'
        else if (word === 'cell') para += ' '
        else if (word === 'pard') st.level = 0
        else if (word === 'outlinelevel') st.level = Math.min(6, Number(arg) + 1)
        else if (word === 'plain') { st.b = st.i = st.sup = st.sub = false }
        else if (word === 'b') st.b = on
        else if (word === 'i') st.i = on
        else if (word === 'super') { st.sup = on; st.sub = false }
        else if (word === 'sub') { st.sub = on; st.sup = false }
        else if (word === 'nosupersub') st.sup = st.sub = false
        else if (word === 'uc') st.uc = Number(arg)
        else if (word === 'f') st.cp = fontCp.get(arg) ?? `windows-${ansi}`
        else if (SYMBOL[word]) text(SYMBOL[word])
    }
    endPara()
    return { html: out, meta: { title: field('title'), author: field('author') } }
}
