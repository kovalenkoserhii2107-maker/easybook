import { zipSync, strToU8 } from 'fflate'
import { randomUUID } from 'node:crypto'
import { escapeXml } from './text.js'

const CSS = `
body { margin: 0; }
p { margin: 0; text-indent: 1.4em; }
h1, h2, h3, h4 { line-height: 1.25; text-align: left; margin: 1.6em 0 .8em; break-after: avoid; text-indent: 0; hyphens: manual; }
h1 + p, h2 + p, h3 + p, h4 + p, hr + p, figure + p { text-indent: 0; }
figure { margin: 1em 0; text-align: center; break-inside: avoid; }
img { max-width: 100%; height: auto; }
blockquote { margin: 1em 1.5em; }
table { border-collapse: collapse; margin: 1em 0; font-size: .9em; }
td, th { border: 1px solid currentColor; padding: .3em .5em; vertical-align: top; }
td p, th p, li p { text-indent: 0; }
pre { white-space: pre-wrap; font-size: .85em; }
hr { border: 0; text-align: center; margin: 1.2em 0; }
hr::before { content: "* * *"; }
`
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg' }

export function sniffImage(b) {
    if (!b || b.length < 12) return null
    if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg'
    if (b[0] === 0x89 && b[1] === 0x50) return 'image/png'
    if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif'
    if (b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57 && b[9] === 0x45) return 'image/webp'
    if (b[0] === 0x42 && b[1] === 0x4d) return 'image/bmp'
    if (/^\s*(<\?xml[^>]*>)?\s*(<!--[\s\S]*?-->|<!DOCTYPE[^>]*>|\s)*<svg[\s>]/i.test(Buffer.from(b.subarray(0, 1000)).toString('latin1'))) return 'image/svg+xml'
    return null
}

/** Копилка картинок: одинаковые хранятся один раз. */
export class ImageStore {
    files = new Map()
    add(data, type = sniffImage(data)) {
        if (!type || !EXT[type]) return null
        const name = `img/${this.files.size + 1}.${EXT[type]}`
        this.files.set(name, { data, type })
        return name
    }
}

/** chapters: [{ title, html (готовый XHTML), sub?: [{ title, id }] }] */
export function buildEpub({ title, author, language, description, chapters, images }) {
    if (!chapters.length) chapters = [{ title, html: '<p></p>' }]
    const files = { mimetype: [strToU8('application/epub+zip'), { level: 0 }] }
    const put = (name, text) => { files[name] = strToU8(text) }
    put('META-INF/container.xml', `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`)
    put('OEBPS/style.css', CSS)
    const lang = escapeXml(language || 'und')
    const name = i => `c${i + 1}.xhtml`
    chapters.forEach((c, i) => put(`OEBPS/${name(i)}`, `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="${lang}" xml:lang="${lang}"><head><title>${escapeXml(c.title)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head><body>
${c.html}
</body></html>`))
    const toc = chapters.map((c, i) => c.hidden ? '' : `<li><a href="${name(i)}">${escapeXml(c.title)}</a>${
        c.sub?.length ? `<ol>${c.sub.map(s => `<li><a href="${name(i)}#${s.id}">${escapeXml(s.title)}</a></li>`).join('')}</ol>` : ''}</li>`).join('')
    put('OEBPS/nav.xhtml', `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Содержание</title></head><body><nav epub:type="toc"><ol>${toc || `<li><a href="${name(0)}">${escapeXml(title)}</a></li>`}</ol></nav></body></html>`)
    const imgs = [...(images?.files ?? [])]
    for (const [n, { data }] of imgs) files[`OEBPS/${n}`] = [new Uint8Array(data), { level: 0 }]
    put('OEBPS/content.opf', `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">urn:uuid:${randomUUID()}</dc:identifier><dc:title>${escapeXml(title)}</dc:title>${
        author ? `<dc:creator>${escapeXml(author)}</dc:creator>` : ''}<dc:language>${lang}</dc:language>${
        description ? `<dc:description>${escapeXml(description)}</dc:description>` : ''}<meta property="dcterms:modified">${new Date().toISOString().slice(0, 19)}Z</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="css" href="style.css" media-type="text/css"/>${
        chapters.map((_, i) => `<item id="c${i + 1}" href="${name(i)}" media-type="application/xhtml+xml"/>`).join('')}${
        imgs.map(([n, { type }], i) => `<item id="i${i + 1}" href="${n}" media-type="${type}"/>`).join('')}</manifest><spine>${
        chapters.map((_, i) => `<itemref idref="c${i + 1}"/>`).join('')}</spine></package>`)
    return Buffer.from(zipSync(files, { level: 6 }))
}
