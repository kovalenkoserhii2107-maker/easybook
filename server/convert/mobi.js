import { UserError } from './zip.js'

export const isMobi = b => b.length > 68 && b.toString('latin1', 60, 68) === 'BOOKMOBI'

/** Название, автор и обложка из заголовков MOBI/AZW3. Текст показывает сама читалка. */
export function convertMobi(buf) {
    const count = buf.readUInt16BE(76)
    const offset = i => i < count ? buf.readUInt32BE(78 + i * 8) : buf.length
    const rec0 = buf.subarray(offset(0), offset(1))
    if (rec0.readUInt16BE(12) !== 0)
        throw new UserError('Книга защищена DRM. Её можно открыть только в приложении магазина, где она куплена.')
    const headerLen = rec0.readUInt32BE(20)
    const enc = rec0.readUInt32BE(28) === 65001 ? 'utf-8' : 'windows-1252'
    const str = b => new TextDecoder(enc).decode(b).trim()
    const firstImage = rec0.readUInt32BE(108)
    const nameAt = rec0.readUInt32BE(84), nameLen = rec0.readUInt32BE(88)
    const exth = new Map()
    if (rec0.readUInt32BE(128) & 0x40) {
        let p = 16 + headerLen
        if (rec0.toString('latin1', p, p + 4) === 'EXTH') {
            const n = rec0.readUInt32BE(p + 8)
            p += 12
            for (let i = 0; i < n && p + 8 <= rec0.length; i++) {
                const type = rec0.readUInt32BE(p), len = rec0.readUInt32BE(p + 4)
                if (len < 8) break
                if (!exth.has(type)) exth.set(type, [])
                exth.get(type).push(rec0.subarray(p + 8, p + len))
                p += len
            }
        }
    }
    const texts = t => (exth.get(t) ?? []).map(str).filter(Boolean)
    const num = t => exth.get(t)?.[0]?.length === 4 ? exth.get(t)[0].readUInt32BE(0) : null
    const coverAt = num(201) ?? num(202)
    const image = coverAt != null && coverAt !== 0xffffffff && firstImage + coverAt < count
        ? Buffer.from(buf.subarray(offset(firstImage + coverAt), offset(firstImage + coverAt + 1))) : null
    return {
        meta: {
            title: texts(503)[0] ?? str(rec0.subarray(nameAt, nameAt + nameLen)),
            author: texts(100).join(', '),
            language: (texts(524)[0] ?? '').toLowerCase().slice(0, 2),
            description: (texts(103)[0] ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim(),
            subjects: texts(105).flatMap(s => s.split(';')),
        },
        cover: image, flow: 'original',
    }
}
