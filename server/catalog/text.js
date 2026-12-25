/** Приводит строку к виду для поиска: без регистра, диакритики и знаков. */
export const fold = s => String(s ?? '').toLowerCase().replace(/й/g, '\u0001').replace(/ї/g, '\u0002').normalize('NFD').replace(/\p{M}+/gu, '')
    .replace(/\u0001/g, 'й').replace(/\u0002/g, 'ї').replace(/['’ʼ`]/g, '').replace(/[^\p{L}\d]+/gu, ' ').trim()

/** Строка поиска: название, черта, автор. По черте узнаётся точное совпадение названия. */
export const searchText = (title, author) => ` ${fold(title)} | ${fold(author)} `
