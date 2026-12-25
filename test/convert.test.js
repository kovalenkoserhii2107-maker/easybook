import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { strFromU8, strToU8, zipSync } from 'fflate'
import { createCanvas } from '@napi-rs/canvas'
import { ingest } from '../server/convert/index.js'
import { unzip } from '../server/convert/zip.js'

const png = (color = '#125163') => { const c = createCanvas(60, 90); const x = c.getContext('2d'); x.fillStyle = color; x.fillRect(0, 0, 60, 90); return c.toBuffer('image/png') }
const cp1251 = s => Buffer.from([...s].map(c => {
    const n = c.codePointAt(0)
    return n < 128 ? n : n >= 0x410 && n <= 0x44f ? n - 0x410 + 0xc0 : { ё: 0xb8, Ё: 0xa8, '—': 0x97, '«': 0xab, '»': 0xbb, і: 0xb3, ї: 0xbf, є: 0xba }[c] ?? 63
}))

async function run(name, data) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'easybook-'))
    const file = path.join(dir, `original${path.extname(name)}`)
    await fs.writeFile(file, data)
    try {
        const r = await ingest({ file, filename: name, outDir: dir })
        const at = f => f && fs.readFile(path.join(dir, f))
        const flow = r.flowFile?.endsWith('.epub') ? unzip(await at(r.flowFile)) : null
        const text = flow && Object.entries(flow).filter(([n]) => /\.xhtml$/.test(n) && !/nav/.test(n)).map(([, d]) => strFromU8(d)).join('\n')
        return { ...r, flow, text, pages: r.pagesFile && await at(r.pagesFile) }
    } finally { await fs.rm(dir, { recursive: true, force: true }) }
}
const story = 'Глава 1\n\nСтарый смотритель маяка каждый вечер поднимался по лестнице и зажигал огонь.\n\nВнизу шумело море, и чайки кричали над скалами.\n\nГлава 2\n\nУтром пришёл корабль, которого никто не ждал.\n'

test('TXT в кодировке Windows-1251 читается и делится на главы', async () => {
    const r = await run('Анна Береговая - Огни.txt', cp1251(story))
    assert.equal(r.title, 'Огни')
    assert.equal(r.author, 'Анна Береговая')
    assert.equal(r.language, 'ru')
    assert.match(r.text, /Старый смотритель маяка/)
    assert.equal(Object.keys(r.flow).filter(n => /\.xhtml$/.test(n) && !/nav/.test(n)).length, 2)
})

test('украинский текст узнаётся', async () => {
    const r = await run('книга.txt', Buffer.from('Їхав козак за Дунай, казав: дівчино, прощай! Ти, конику вороненький, неси та гуляй. Її очі світилися щастям, і він це пам’ятав.'))
    assert.equal(r.language, 'uk')
})

test('FB2: название, автор, обложка и картинки', async () => {
    const cover = png().toString('base64')
    const r = await run('book.fb2', Buffer.from(`<?xml version="1.0" encoding="utf-8"?><FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink"><description><title-info><genre>sf</genre><author><first-name>Анна</first-name><last-name>Береговая</last-name></author><book-title>Огни</book-title><coverpage><image l:href="#c.png"/></coverpage><lang>ru</lang></title-info></description><body><section><title><p>Первая</p></title><p>Текст книги.</p></section></body><binary id="c.png" content-type="image/png">${cover}</binary></FictionBook>`))
    assert.deepEqual([r.title, r.author, r.language, r.format], ['Огни', 'Анна Береговая', 'ru', 'fb2'])
    assert.ok(r.coverFile)
    assert.ok(r.subjects.includes('sf'))
})

test('HTML: скрипты вырезаются, картинки из data: сохраняются', async () => {
    const r = await run('page.html', Buffer.from(`<html><head><title>Огни</title><script>alert(1)</script></head><body><h1>Огни</h1><p onclick="alert(2)">Абзац <b>жирный</b>.</p><img src="data:image/png;base64,${png().toString('base64')}"></body></html>`))
    assert.doesNotMatch(r.text, /alert|onclick|<script/)
    assert.match(r.text, /<(b|strong)>жирный/)
    assert.ok(Object.keys(r.flow).some(n => /\.png$/.test(n)))
})

test('CBZ: страницы идут в человеческом порядке', async () => {
    const r = await run('комикс.cbz', Buffer.from(zipSync({ 'p10.png': png('#a00'), 'p2.png': png('#0a0'), 'p1.png': png('#00a') })))
    const files = unzip(r.pages), names = Object.keys(files).filter(n => /\.(png|jpe?g)$/.test(n)).sort()
    assert.equal(names.length, 3)
    assert.deepEqual(Buffer.from(files[names[0]]), png('#00a'))
    assert.deepEqual(Buffer.from(files[names[2]]), png('#a00'))
})

test('PDF: текст переносится в удобный вид, исходные страницы остаются', async () => {
    const objs = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 400 600]/Contents 5 0 R/Resources<</Font<</F1 4 0 R>>>>>>', '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>']
    const lines = ['The keeper of the old lighthouse climbed the stairs', 'every evening and lit the lamp above the quiet sea,', 'while the gulls were crying over the dark rocks and', 'the boats were coming home one after another.']
    const body = `BT /F1 12 Tf 14 TL 40 500 Td ${lines.map(l => `(${l}) Tj T*`).join(' ')} ET`
    objs.push(`<</Length ${body.length}>>\nstream\n${body}\nendstream`)
    let pdf = '%PDF-1.4\n'
    const at = objs.map((o, i) => { const p = pdf.length; pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; return p })
    const xref = pdf.length
    pdf += `xref\n0 6\n0000000000 65535 f \n${at.map(p => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<</Size 6/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`
    const r = await run('doc.pdf', Buffer.from(pdf, 'latin1'))
    assert.match(r.text.replace(/\s+/g, ' '), /climbed the stairs every evening and lit the lamp/)
    assert.ok(r.pagesFile)
})

test('EPUB с DRM и мусор отклоняются с понятным текстом', async () => {
    const drm = zipSync({ mimetype: strToU8('application/epub+zip'), 'META-INF/container.xml': strToU8('<container><rootfiles><rootfile full-path="c.opf"/></rootfiles></container>'), 'c.opf': strToU8('<package/>'), 'META-INF/encryption.xml': strToU8('<e/>'), 'META-INF/rights.xml': strToU8('<r/>') })
    await assert.rejects(run('a.epub', Buffer.from(drm)), /DRM/)
    await assert.rejects(run('a.exe', Buffer.from([0x4d, 0x5a, 0, 0, 0, 1, 2, 3, 0, 0])), /не поддерживается/)
})
