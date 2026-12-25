// Определение кодировки: в старых txt и fb2 на русском и украинском
// встречаются windows-1251, koi8 и cp866, и почти никогда они не подписаны.
const COMMON = new Set('оеаинтсрвлкмдпуияіїєзбгчйхжшюцщєґыьэ')

function cyrillicScore(text) {
    let score = 0, total = 0
    for (const ch of text) {
        const c = ch.codePointAt(0)
        if (c < 128) continue
        total++
        if (COMMON.has(ch)) score += 1
        else if (/\p{Ll}/u.test(ch) && c >= 0x400 && c < 0x530) score += 0.5
        else if (/\p{Lu}/u.test(ch) && c >= 0x400 && c < 0x530) score += 0.1
        else if ('«»—–…№“”„’'.includes(ch)) score += 0.4
        else score -= 1
    }
    return total ? score / total : 0
}

export function detectEncoding(buf) {
    if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return 'utf-8'
    if (buf[0] === 0xff && buf[1] === 0xfe) return 'utf-16le'
    if (buf[0] === 0xfe && buf[1] === 0xff) return 'utf-16be'
    const sample = buf.subarray(0, 200_000)
    let evenZero = 0, oddZero = 0
    for (let i = 0; i < Math.min(sample.length, 4000); i++)
        if (sample[i] === 0) i % 2 ? oddZero++ : evenZero++
    if (oddZero > 200 && oddZero > evenZero * 4) return 'utf-16le'
    if (evenZero > 200 && evenZero > oddZero * 4) return 'utf-16be'
    try {
        new TextDecoder('utf-8', { fatal: true }).decode(sample, { stream: true })
        return 'utf-8'
    } catch { /* не utf-8 */ }
    let high = 0, letters = 0
    for (const b of sample) {
        if (b >= 0x80) high++
        else if ((b | 32) >= 97 && (b | 32) <= 122) letters++
    }
    if (high < (high + letters) * 0.25) return 'windows-1252'
    return ['windows-1251', 'koi8-u', 'ibm866']
        .map(enc => [enc, cyrillicScore(new TextDecoder(enc).decode(sample.subarray(0, 20_000)))])
        .sort((a, b) => b[1] - a[1])[0][0]
}

export const decodeText = buf =>
    new TextDecoder(detectEncoding(buf)).decode(buf).replace(/^\uFEFF/, '')

export const escapeXml = s => String(s ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const HEADING = /^(глава|часть|книга|том|раздел|пролог|эпилог|предисловие|послесловие|введение|заключение|розділ|глава|частина|епілог|передмова|післямова|вступ|chapter|part|book|prologue|epilogue|preface|introduction)(?=[\s.:,—–-]|$)/i
const NUMERAL = /^(?:[IVXLC]{1,7}|\d{1,3})\.?$/

export const looksLikeHeading = line => {
    const s = line.trim()
    if (!s || s.length > 90) return false
    if (NUMERAL.test(s)) return true
    if (!HEADING.test(s)) return false
    // «Книга лежала на столе.» — это предложение, а не заголовок.
    const rest = s.replace(HEADING, '').trim()
    return !rest || /^[\d.:—–-]/.test(rest) || /^[IVXLC]+\b/.test(rest)
        || (!/[.,;]$/.test(s) && /^\p{Lu}/u.test(rest)) || (rest.length < 24 && !/[.,;:!?…]$/.test(s))
}

export function guessLanguage(text) {
    const s = text.slice(0, 40_000)
    const n = re => (s.match(re) ?? []).length
    const cyr = n(/[а-яёіїєґ]/gi), lat = n(/[a-z]/gi)
    if (cyr > lat) return n(/[іїєґ]/gi) > n(/[ыэъё]/gi) ? 'uk' : 'ru'
    if (lat < 100) return ''
    const words = { en: /\b(the|and|of|was|that)\b/gi, de: /\b(der|und|die|das|nicht)\b/gi, fr: /\b(les|des|une|dans|est)\b/gi, es: /\b(que|los|una|del|con)\b/gi, pl: /\b(się|nie|jest|że|był)\b/gi, it: /\b(che|non|della|sono|per)\b/gi }
    const best = Object.entries(words).map(([l, re]) => [l, n(re)]).sort((a, b) => b[1] - a[1])[0]
    return best[1] > 5 ? best[0] : ''
}

/** Простой текст → главы с абзацами. */
export function textToChapters(text, fallbackTitle = 'Текст') {
    const lines = text.replace(/\r\n?/g, '\n').replace(/\f/g, '\n\n').split('\n').map(l => l.replace(/\s+$/, ''))
    const filled = lines.filter(l => l.trim())
    const lengths = filled.map(l => l.length).sort((a, b) => a - b)
    const p95 = lengths[Math.floor(lengths.length * 0.95)] ?? 0
    // Текст с жёстким переносом строк: много строк почти одинаковой длины.
    const wrapped = p95 > 0 && p95 <= 110 && filled.length > 8
        && filled.filter(l => l.length > p95 * 0.8).length / filled.length > 0.4
    const indented = filled.filter(l => /^(\s{2,}|\t)\S/.test(l)).length / (filled.length || 1)
    const byIndent = wrapped && indented > 0.05 && indented < 0.7

    const blocks = []
    let cur = []
    const flush = () => {
        if (cur.length) blocks.push({
            text: cur.reduce((a, b) => /\p{L}-$/u.test(a) && /^\p{Ll}/u.test(b) ? a.slice(0, -1) + b : `${a} ${b}`),
            lone: cur.length === 1,
        })
        cur = []
    }
    for (const line of lines) {
        const t = line.trim()
        if (!t) { flush(); continue }
        if (!wrapped || looksLikeHeading(t) || (byIndent && /^(\s{2,}|\t)/.test(line))) flush()
        cur.push(t)
        if (!wrapped || looksLikeHeading(t)) flush()
    }
    flush()

    const chapters = []
    let chapter = null
    for (const { text: t, lone } of blocks) {
        if (lone && looksLikeHeading(t)) {
            // «Глава 1» и сразу «Часть первая» — один общий заголовок.
            if (chapter && !chapter.html.length) chapter.title += `. ${t}`
            else chapters.push(chapter = { title: t, html: [] })
            continue
        }
        if (!chapter) chapters.push(chapter = { title: fallbackTitle, html: [], untitled: true })
        chapter.html.push(/^[*\s_-]{3,}$/.test(t) ? '<hr/>' : `<p>${escapeXml(t)}</p>`)
    }
    return chapters.map(c => ({
        title: c.title,
        html: (c.untitled ? '' : `<h2>${escapeXml(c.title)}</h2>`) + c.html.join('\n'),
    }))
}
