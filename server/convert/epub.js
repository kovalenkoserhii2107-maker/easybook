import { DOMParser } from 'linkedom'
import path from 'node:path/posix'
import { strFromU8 } from 'fflate'
import { unzip, UserError } from './zip.js'

const strip = s => s.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()

export function convertEpub(buf) {
    const isText = n => /\.(opf|xml)$/i.test(n)
    const files = unzip(buf, isText)
    const parse = s => new DOMParser().parseFromString(s, 'text/xml')
    const container = files['META-INF/container.xml']
    const opfPath = (container && /full-path\s*=\s*["']([^"']+)["']/.exec(strFromU8(container))?.[1])
        ?? Object.keys(files).find(n => n.endsWith('.opf'))
    if (!opfPath || !files[opfPath]) throw new UserError('Это повреждённый EPUB: внутри нет описания книги.')
    const enc = files['META-INF/encryption.xml']
    if (enc && files['META-INF/rights.xml'])
        throw new UserError('Книга защищена DRM. Её можно открыть только в приложении магазина, где она куплена.')
    const opf = parse(strFromU8(files[opfPath]))
    const all = name => [...opf.getElementsByTagName(`dc:${name}`), ...opf.getElementsByTagName(name)]
        .map(e => strip(e.textContent)).filter(Boolean)
    const items = [...opf.getElementsByTagName('item'), ...opf.getElementsByTagName('opf:item')]
    const metas = [...opf.getElementsByTagName('meta'), ...opf.getElementsByTagName('opf:meta')]
    const get = (e, a) => e?.getAttribute(a) ?? ''

    const isImage = e => /^image\//.test(get(e, 'media-type'))
    const coverId = get(metas.find(m => get(m, 'name') === 'cover'), 'content')
    const item = items.find(e => /\bcover-image\b/.test(get(e, 'properties')))
        ?? items.find(e => isImage(e) && (get(e, 'id') === coverId || get(e, 'href') === coverId))
        ?? items.find(e => isImage(e) && /cover/i.test(get(e, 'id') + get(e, 'href')))
    let cover = null
    if (item) {
        const p = path.join(path.dirname(opfPath), decodeURIComponent(get(item, 'href')))
        const data = unzip(buf, n => n === p)[p]
        if (data) cover = Buffer.from(data)
    }
    return {
        meta: {
            title: all('title')[0] ?? '',
            author: all('creator').join(', '),
            language: (all('language')[0] ?? '').toLowerCase().slice(0, 2),
            description: all('description')[0] ?? '',
            subjects: all('subject'),
        },
        cover, flow: 'original',
    }
}
