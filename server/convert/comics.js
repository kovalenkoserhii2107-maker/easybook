import { zipSync } from 'fflate'
import { createExtractorFromData } from 'node-unrar-js'
import { unzip, UserError } from './zip.js'
import { sniffImage } from './epub-build.js'

const isImg = n => /\.(jpe?g|png|gif|webp)$/i.test(n) && !/(^|\/)[._]/.test(n)
const byName = new Intl.Collator('en', { numeric: true, sensitivity: 'base' }).compare

/** Комикс из zip или rar → архив страниц с ровной нумерацией. */
export async function convertComic(buf, kind) {
    let files
    if (kind === 'cbz') files = unzip(buf, isImg)
    else {
        const ex = await createExtractorFromData({ data: Uint8Array.from(buf).buffer })
        files = {}
        for (const f of ex.extract({ files: h => !h.flags.directory && isImg(h.name) }).files) files[f.fileHeader.name] = f.extraction
    }
    const pages = Object.keys(files).sort(byName).map(n => [n, files[n], sniffImage(files[n])]).filter(p => p[2])
    if (!pages.length) throw new UserError('В архиве нет ни книги, ни картинок.')
    const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp' }
    const out = {}
    pages.forEach(([, data, type], i) => { out[`${String(i + 1).padStart(5, '0')}.${ext[type]}`] = [data, { level: 0 }] })
    return { meta: { subjects: ['comics'] }, cover: Buffer.from(pages[0][1]), pages: { ext: 'cbz', data: Buffer.from(zipSync(out)) } }
}
