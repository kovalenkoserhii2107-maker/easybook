import { mapSubjects } from '../genres.js'

const EPUB = 'https://ws-export.wmcloud.org/'
const LANGS = ['uk', 'ru', 'en', 'pl', 'de', 'fr', 'es', 'it']
// Категории разделов, из которых собираются жанры.
export const CATEGORIES = { uk: {}, ru: {} }

export function makeWikisource(cachedJson) {
    const api = (lang, params) => cachedJson(`https://${lang}.wikisource.org/w/api.php?${new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', ...params })}`)
    const props = { prop: 'categories|pageimages|info', cllimit: 'max', clshow: '!hidden', piprop: 'thumbnail', pithumbsize: '400' }
    return { id: 'wikisource', name: 'Викитека', api, props, EPUB, LANGS, mapSubjects }
}
