import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { strFromU8, strToU8, zipSync } from 'fflate'
import { openDb } from '../server/db.js'
import { authors, parseCatalog, topRanks } from '../server/catalog/gutenberg.js'
import { trimExport, wikisource } from '../server/catalog/wikisource.js'
import { refresh } from '../server/catalog/refresh.js'
import { makeStore } from '../server/catalog/store.js'
import { pick, taste, variety } from '../server/catalog/recommend.js'
import { mapSubjects } from '../server/genres.js'
import { unzip } from '../server/convert/zip.js'

const csv = `Text#,Type,Issued,Title,Language,Authors,Subjects,LoCC,Bookshelves
1342,Text,1998-06-01,Pride and Prejudice,en,"Austen, Jane, 1775-1817",Courtship -- Fiction,PR,Best Books Ever Listings; Category: Romance
35,Text,1992-10-01,"The Time Machine
An Invention",en,"Wells, H. G. (Herbert George), 1866-1946",Science fiction,PR,Category: Science-Fiction & Fantasy
99,Sound,1992-10-01,Audio,en,X,,,
2600,Text,2001-04-01,War and Peace,en,"Tolstoy, Leo, graf, 1828-1910; Maude, Aylmer, 1858-1938 [Translator]",Historical fiction,PG,"Bestsellers, American, 1895-1923"
`
const top = '<h2 id="books-last1">x</h2><ol><li><a href="/ebooks/35">a</a></li></ol><h2 id="authors-last1"></h2><h2 id="books-last30">x</h2><ol><li><a href="/ebooks/2600">b</a></li><li><a href="/ebooks/35">a</a></li></ol>'

test('каталог Gutenberg разбирается: авторы, жанры, популярность', () => {
    assert.deepEqual([...topRanks(top)], [['2600', 1], ['35', 2]])
    const rows = new Map(parseCatalog(csv, top).map(r => [r.id, r]))
    assert.equal(rows.size, 3)
    assert.equal(rows.get('1342').author, 'Jane Austen')
    assert.equal(rows.get('35').title, 'The Time Machine An Invention')
    assert.equal(rows.get('35').author, 'H. G. Wells')
    assert.ok(rows.get('35').genres.includes('scifi'))
    assert.equal(rows.get('2600').author, 'Leo Tolstoy')
    assert.ok(rows.get('2600').genres.includes('bestseller'))
    assert.ok(rows.get('2600').popularity > rows.get('35').popularity && rows.get('35').popularity > rows.get('1342').popularity)
    assert.equal(authors('Homer, 751? BCE-651? BCE'), 'Homer')
})

test('поиск по каталогу не чувствителен к регистру, диакритике и порядку слов', async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'easybook-'))
    const db = openDb(dir)
    t.after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }) })
    const row = (id, title, author, language, genres, popularity) => ({ source: 'x', id, title, author, language, genres, popularity })
    await refresh(db, { id: 'x', name: 'x', load: async () => [
        row('1', 'Кайдашева сім’я', 'Іван Нечуй-Левицький', 'uk', ['classic'], 0.5), row('2', 'Идиот', 'Фёдор Достоевский', 'ru', ['classic'], 0.9),
        row('3', 'Les Misérables', 'Victor Hugo', 'fr', ['prose'], 0.4), row('4', 'Idiot tales', 'Nobody', 'en', ['humor'], 0.1), row('5', 'Записки об Идиоте', 'Критик', 'ru', [], 1),
    ] }, true)
    const s = makeStore(db), ids = f => s.search(f).books.map(b => b.id)
    assert.deepEqual(ids({ q: "кайдашева сім'я" }), ['1'])
    assert.deepEqual(ids({ q: 'федор достоевский идиот' }), ['2'])
    assert.deepEqual(ids({ q: 'miserables hugo' }), ['3'])
    assert.deepEqual(ids({ q: 'идиот' }), ['2', '5'])
    assert.deepEqual(ids({ genre: 'classic', lang: 'uk' }), ['1'])
    assert.deepEqual(ids({ q: "%' OR 1=1 --" }), [])
    assert.deepEqual(s.popular({ author: 'Ф. Достоевский' }).map(b => b.id), ['2'])
})

test('снимок Викитеки: книги на обоих языках, нужные поля', async () => {
    const rows = await wikisource.load()
    for (const [lang, n] of [['uk', 300], ['ru', 3000]]) assert.ok(rows.filter(r => r.language === lang).length > n, lang)
    assert.ok(rows.every(r => r.title && r.id.startsWith(`${r.language}:`) && r.popularity >= 0 && r.popularity <= 1))
    assert.equal(new Set(rows.map(r => r.id)).size, rows.length)
})

test('из выгрузки Викитеки убираются шрифты, титул и справка', () => {
    const page = '<html xmlns="http://www.w3.org/1999/xhtml"><body><p>Текст</p></body></html>'
    const out = unzip(trimExport(Buffer.from(zipSync({
        mimetype: strToU8('application/epub+zip'), 'OPS/fonts/FreeSerif.ttf': new Uint8Array(5000), 'OPS/title.xhtml': strToU8(page), 'OPS/about.xhtml': strToU8(page), 'OPS/c0_A.xhtml': strToU8(page),
        'OPS/main.css': strToU8('@font-face { src: url("fonts/FreeSerif.ttf");}\nbody { font-family: "FreeSerif" }\nbody { line-height: 1.2 }'),
        'OPS/content.opf': strToU8('<manifest><item id="title" href="title.xhtml" media-type="x" /><item id="f" href="fonts/FreeSerif.ttf" media-type="font/ttf" /><item id="c0" href="c0_A.xhtml" media-type="x" /><item id="about" href="about.xhtml" media-type="x" /></manifest><spine><itemref idref="title" linear="yes" /><itemref idref="c0" linear="yes" /><itemref idref="about" linear="yes" /></spine>'),
    }))))
    assert.deepEqual(Object.keys(out).sort(), ['OPS/c0_A.xhtml', 'OPS/content.opf', 'OPS/main.css', 'mimetype'])
    assert.equal(strFromU8(out['OPS/content.opf']), '<manifest><item id="c0" href="c0_A.xhtml" media-type="x" /></manifest><spine><itemref idref="c0" linear="yes" /></spine>')
    assert.doesNotMatch(strFromU8(out['OPS/main.css']), /FreeSerif/)
    // Страница без текста книги — не книга.
    assert.equal(trimExport(Buffer.from(zipSync({ 'OPS/content.opf': strToU8('<x/>') }))), null)
})

test('рекомендации: по жанрам полки, без повторов и того, что уже есть', () => {
    const shelf = [{ title: 'Бункер', author: 'Хью Хауи', genres: ['scifi'], progress: 1, finishedAt: 1, language: 'ru' }]
    const c = (title, author, genres, popularity) => ({ title, author, genres, popularity })
    const list = pick([c('Бункер', 'Хью Хауи', ['scifi'], 1), c('Стихи', 'А Б', ['poetry'], 0.9), c('Машина времени', 'Г Уэллс', ['scifi'], 0.2), c('Машина времени (1900)', 'Герберт Уэллс', ['scifi'], 0.1)], shelf, taste(shelf))
    assert.deepEqual(list.map(b => b.title), ['Машина времени', 'Стихи'])
    assert.equal(variety([1, 2, 3].map(n => c(`Том ${n}`, 'Один', [], 0))).length, 2)
})

test('жанры узнаются по кодам FB2 и рубрикам', () => {
    assert.deepEqual(mapSubjects(['sf_social']), ['scifi'])
    assert.deepEqual(mapSubjects(['Detective and mystery stories']), ['detective'])
    assert.ok(!mapSubjects(['Science-Fiction & Fantasy']).includes('science'))
})
