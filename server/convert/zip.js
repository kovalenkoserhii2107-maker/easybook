import { unzipSync } from 'fflate'

const MAX_TOTAL = 1024 * 1024 * 1024

/** Читает из архива только нужные файлы и не даёт «zip-бомбе» съесть память. */
export function unzip(buf, want = () => true) {
    let total = 0
    return unzipSync(buf, {
        filter: f => {
            if (f.name.endsWith('/') || f.name.startsWith('__MACOSX/') || !want(f.name)) return false
            total += f.originalSize
            if (total > MAX_TOTAL) throw new UserError('Архив слишком большой после распаковки.')
            return true
        },
    })
}
export function zipNames(buf) {
    const names = []
    unzipSync(buf, { filter: f => { names.push(f.name); return false } })
    return names.filter(n => !n.endsWith('/') && !n.startsWith('__MACOSX/'))
}

/** Ошибка, текст которой можно показать человеку. */
export class UserError extends Error {}
