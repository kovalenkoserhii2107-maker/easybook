// Собирает каталог украинской и русской Викитеки в server/catalog/wikisource.json.gz из официальных дампов
// Wikimedia (dumps.wikimedia.org) и открытой статистики просмотров. Нужны curl и bzcat, около 350 МБ места.
// Запуск: npm run catalog:wikisource. Скачанное лежит в CACHE_DIR; чтобы взять свежие дампы, удалите папку.
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import { execFileSync, spawn } from 'node:child_process'
import { createGunzip, gzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { mapSubjects } from '../server/genres.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const cacheDir = process.env.CACHE_DIR ?? path.join(root, 'data', 'wikisource-dumps')
const out = path.join(root, 'server', 'catalog', 'wikisource.json.gz')
const MIN_BYTES = 9000 // в кириллице около 4500 знаков: меньше — страничка, а не книга
const UA = 'Easybook/1.0 (self-hosted personal e-book reader)'

fs.mkdirSync(cacheDir, { recursive: true })
function dump(name) {
    const file = path.join(cacheDir, name)
    if (!fs.existsSync(file)) {
        execFileSync('curl', ['-fsS', '-A', UA, '-o', `${file}.part`, `https://dumps.wikimedia.org/${name.split('-')[0]}/latest/${name}`], { stdio: 'inherit' })
        fs.renameSync(`${file}.part`, file)
    }
    return file
}
const lines = stream => readline.createInterface({ input: stream, crlfDelay: Infinity })
const sql = name => lines(fs.createReadStream(dump(name)).pipe(createGunzip()))
const unquote = s => s.replace(/\\(.)/g, '$1').replace(/_/g, ' ')
const sleep = ms => new Promise(r => setTimeout(r, ms))

/** Просмотры за последние 12 месяцев: название страницы → сумма. */
async function views(lang) {
    const total = new Map(), now = new Date()
    for (let i = 1; i <= 12; i++) {
        const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1))
        const month = `${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`
        const file = path.join(cacheDir, `views-${lang}-${month.replace('/', '-')}.json`)
        for (let n = 0; !fs.existsSync(file) && n < 8; n++) {
            const res = await fetch(`https://wikimedia.org/api/rest_v1/metrics/pageviews/top/${lang}.wikisource/all-access/${month}/all-days`, { headers: { 'user-agent': UA } }).catch(() => null)
            if (res?.ok) fs.writeFileSync(file, await res.text())
            else if (res?.status === 404) break
            else await sleep(1000 * Math.min(60, 2 + (Number(res?.headers.get('retry-after')) || 15)))
        }
        if (!fs.existsSync(file)) { console.log(`Нет просмотров ${lang} за ${month}`); continue }
        for (const a of JSON.parse(fs.readFileSync(file, 'utf8')).items[0].articles) {
            const t = a.article.replace(/_/g, ' ')
            total.set(t, (total.get(t) ?? 0) + a.views)
        }
    }
    return page => { let s = 0; for (const [t, n] of total) if (t === page || t.startsWith(`${page}/`)) s += n; return s }
}

const PAPER = /^(закон|наказ |спільна заява|програма |угода |грамота |англо-|постанова|рішення|указ|конституц|кримінальн|цивільн|кодекс|архів|статут|розпорядження|промова президента|виступ президента|щорічне послання|вирок|ухвала|конвенц|декларац|гражданский кодекс|уголовный|федеральный|постановление|приказ|директива|договор|устав |энциклопед|словар|меморандум|дсту|довідка служб|нп-\d|книга (пророка|приказок|йова|суддів|естер|рут|ездри|неемії|еклезіаст|ісуса|товита|юдит)|(перша|друга|третя|четверта|п'ята) книга|дії святих апостолів|плач єремії|сура \d)/i
const surnameOf = a => a.toLowerCase().replace(/ё/g, 'е').split(/[\s,]+/).at(-1)
const keyOf = (title, author) => `${title.toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\d]+/gu, '')}|${surnameOf(author)}`

/** Из нескольких изданий одной книги оставляем одно: современное правописание важнее, затем полнота. */
function dedupe(list) {
    const groups = Map.groupBy(list, b => keyOf(b.title, b.author))
    return [...groups.values()].map(g => {
        const full = Math.max(...g.map(b => b.bytes)) / 2
        const best = g.filter(b => b.bytes >= full).sort((a, b) => (b.modern ?? 0) - (a.modern ?? 0) || b.bytes - a.bytes)[0]
        return { ...best, views: Math.max(...g.map(b => b.views)), genres: best.genres.length ? best.genres : g.find(b => b.genres.length)?.genres ?? [] }
    })
}

// Авторы художественной прозы и поэзии: в Викитеке их книги часто не разложены по жанрам.
const UK_CLASSICS = new Set(`Шевченко|Франко|Українка|Нечуй-Левицький|Мирний|Коцюбинський|Кобилянська|Куліш|Вовчок|Котляревський|Квітка-Основ'яненко|Грінченко|Хвильовий|Підмогильний|Винниченко|Стефаник|Черемшина|Мартович|Маковей|Лепкий|Кащенко|Федькович|Глібов|Руданський|Карпенко-Карий|Старицький|Кропивницький|Тесленко|Васильченко|Хоткевич|Гребінка|Стороженко|Костомаров|Гоголь|Вишня|Олесь|Вороний|Самійленко|Грабовський|Щоголів|Плужник|Йогансен|Кобринська|Королева|Чайковський|Кониський|Свидницький|Сковорода|Яцків|Черкасенко|Кримський|Верн|По|Твен|Лондон|Шекспір|Сенкевич|Андерсен|Вайлд|Дікенс|Мопассан|Гамсун|Кіплінґ|Чехов|Толстой|Гейне|Гете|Вольтер|Франс|Гюго|Мольєр|Гомер|Свіфт|Дефо|Стівенсон|Дойль|Меріме|Ібсен|Байрон|Міцкевич|Пушкін|Тургенєв`.toLowerCase().split('|'))
const RU_CLASSICS = new Set(`Пушкин|Лермонтов|Гоголь|Достоевский|Толстой|Тургенев|Чехов|Гончаров|Лесков|Островский|Салтыков-Щедрин|Некрасов|Грибоедов|Бунин|Куприн|Короленко|Андреев|Булгаков|Горький|Замятин|Карамзин|Жуковский|Крылов|Фонвизин|Герцен|Чернышевский|Аксаков|Гаршин|Диккенс|Бальзак|Гюго|Флобер|Стендаль|Мопассан|Золя|Гёте|Шиллер|Шекспир|Мольер|Сервантес|Свифт|Дефо|Скотт|Теккерей|Остин|Бронте|Элиот|Уайльд|Твен|По|Ирвинг|Ибсен|Гамсун|Сенкевич|Данте|Гомер|Дюма|Верн|Байрон|Гофман|Мериме|Франс|Киплинг|Лондон|Стивенсон`.toLowerCase().replace(/ё/g, 'е').split('|'))
// Рубрик «Детективы» в Викитеке нет, фантастика размечена редко: узнаём по авторам и названиям.
const AUTHOR_GENRES = {
    detective: new Set('картер|леблан|габорио|леру|шкляревский|дудоров-орловец|антропов|честертон|хьюм|габоріо'.split('|')),
    scifi: new Set('верн|уэллс|веллс|беляев|циолковский'.split('|')),
}
function addGenres(genres, title, author) {
    const s = surnameOf(author)
    if (AUTHOR_GENRES.detective.has(s) || /сыщик|сыскн|шерлок|холмс|пинкертон|детектив/i.test(title)) genres.unshift('detective')
    if (AUTHOR_GENRES.scifi.has(s) && !genres.includes('biography')) genres.unshift('scifi')
    return [...new Set(genres)].slice(0, 5)
}
const FICTION = /рассказ|повест|роман(ы|\s|$)|новелл|проза|сказк|поэм|пьес|комеди|трагеди|драм|фантастик|приключен|басн|стихотворен|поэзи|оповідан|повіст|казк|драм|комеді|трагеді|поем|п.єс|вірш/i

const NOT_A_PERSON = /^(Поэзия|Проза|Критика|Публицистика|Литература|Публикации|Сборник|Письма|Произведения|Статьи|Переводы|Рассказы|Повести|Романы|Сказки|Русская|Драматургия|Пьесы|Стихотворения|Поэмы|Очерки|Мемуары|Дневники|Книги|Речи|Басни|Эпиграммы|Сонеты|Фельетоны|Новеллы|Трагедии|Комедии|Баллады|Воспоминания|Песни|Проповеди|Трактаты|Эссе|Оды|Романсы|Ораторские|Перевод)/

async function ukrainian() {
    const seen = await views('uk')
    const texts = new Map(), scans = new Map(), kind = new Map()
    let title = '', ns = '', keep = false, buf = null
    const bz = spawn('bzcat', [dump('ukwikisource-latest-pages-articles.xml.bz2')])
    for await (const l of lines(bz.stdout)) {
        if (buf === null) {
            if (l.startsWith('    <title>')) title = l.slice(11, l.lastIndexOf('</title>'))
            else if (l.startsWith('    <ns>')) { ns = l.slice(8, l.lastIndexOf('</ns>')); keep = ns === '0' || ns === '250' }
            else if (l.startsWith('    <redirect')) keep = false
            else if (keep && l.startsWith('      <text ')) buf = [l.slice(l.indexOf('>') + 1)]
            else continue
        } else buf.push(l)
        const last = buf?.at(-1)
        if (last?.endsWith('</text>') || (buf?.length === 1 && l.endsWith('/>'))) {
            const text = l.endsWith('/>') && buf.length === 1 && !last.endsWith('</text>') ? '' : buf.join('\n').slice(0, -7)
            const name = unescape(title)
            if (ns === '0') texts.set(name, unescape(text))
            else {
                const page = name.replace(/^[^:]+:/, '')
                scans.set(page, Buffer.byteLength(text))
                if (/(?<!\p{L})(ява|дія|дїя|сцена) +(перша|друга|третя|[IVXІ]+|\d+)/iu.test(text)) kind.set(page, 'drama')
                else if (/&lt;poem/.test(text)) kind.set(page, 'poetry')
            }
            buf = null
        }
    }
    const children = new Map()
    for (const t of texts.keys()) for (let i = t.indexOf('/'); i > 0; i = t.indexOf('/', i + 1)) {
        const p = t.slice(0, i)
        children.set(p, [...children.get(p) ?? [], t])
    }
    const own = t => {
        const x = texts.get(t) ?? ''
        let n = Buffer.byteLength(x), poetry = 0, drama = 0, pages = 0
        for (const [, a] of x.matchAll(/<pages\s([^>]*)>/g)) {
            const attr = k => new RegExp(`\\b${k}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s/>]+))`).exec(a)?.slice(1).find(Boolean) ?? ''
            const nums = attr('include').split(',').flatMap(r => { const [f, to = f] = r.split('-').map(Number); return f ? range(f, to) : [] })
            if (attr('from')) nums.push(...range(Number(attr('from')), Number(attr('to') || attr('from'))))
            for (const i of nums) {
                const key = `${attr('index')}/${i}`, k = kind.get(key)
                n += scans.get(key) ?? 0; pages++
                poetry += k === 'poetry'; drama += k === 'drama'
            }
        }
        return { n, poetry, drama, pages }
    }
    const header = t => {
        const m = /\{\{\s*(заголовок|заголовок перекладу|фольк)\s*\n?([\s\S]*?)\n\s*\}\}/i.exec((texts.get(t) ?? '').slice(0, 6000))
        if (!m) return null
        const f = k => new RegExp(`\\|\\s*${k}\\s*=[ \\t]*([^\\n]*)`, 'i').exec(m[2])?.[1].replace(/<!--.*?(-->|$)/g, '').trim() ?? ''
        const plain = s => s.replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1').replace(/<\/?(br|small|p|div)[^>]*>|&nbsp;|\u00a0/gi, ' ').replace(/\{\{[^}]*\}\}|<[^>]+>|'{2,}/g, '').replace(/^\.\.\/?$/, '').replace(/\s+/g, ' ').trim()
        return { title: plain(f('назва')), author: plain(f('автор')), notes: plain(f('примітки')), spelling: f('правопис'), section: f('секція') }
    }
    const found = []
    const consider = (page, work, author) => {
        const h = header(page)
        if (!h || PAPER.test(page)) return
        const parts = [page, ...children.get(page) ?? []].map(own), sum = k => parts.reduce((s, p) => s + p[k], 0)
        const bytes = sum('n')
        if (bytes < MIN_BYTES) return
        const x = texts.get(page)
        const cats = [...x.matchAll(/\[\[\s*(?:Категорія|Category)\s*:\s*([^\]|]+)/gi)].map(m => m[1].trim())
        if (cats.some(c => /закон|постанов|промов|архів|документ|словник|журнал|енциклопед|газет|рішення|населен/i.test(c))) return
        const name = (work ?? (h.title || page.split('/').at(-1))).replace(/\s*\((?:\d{4}|[^)]*(?:переклад|пер\.)[^)]*)\)$/i, '').replace(/[\s.,]+$/, '')
        const who = (h.author || author || '').replace(/\s*\([^)]*\)$/, '')
        if (PAPER.test(name)) return
        if (/закон|рада|уряд|президент|суд$|комітет/i.test(who)) return
        const genres = mapSubjects([...cats, h.notes.slice(0, 80), x.slice(0, 1500).match(/(?<!\p{L})(повість|роман|оповідання|казка|драма|комедія|поема|трагедія|спогади)(?!\p{L})/iu)?.[0] ?? ''], 4)
        if (/народн(а|і) казк/i.test(page + cats.join()) && !genres.includes('tales')) genres.unshift('tales')
        if (sum('drama') >= 3 && !genres.includes('drama')) genres.unshift('drama')
        else if ((sum('poetry') > sum('pages') * 0.6 || (!sum('pages') && x.includes('<poem>'))) && !genres.includes('drama') && !genres.includes('poetry')) genres.unshift('poetry')
        if (UK_CLASSICS.has(surnameOf(who))) genres.push(...genres.length ? [] : ['prose'], 'classic')
        // «Ж» — желехівка, «М» — максимовичівка и т. п.; пусто и «С» — нынешнее правописание, «Х…» — близкое к нему.
        const modern = /^С?$/.test(h.spelling) ? 2 : /^(Х|1921|ГР)/.test(h.spelling) ? 1 : 0
        found.push({ lang: 'uk', page, title: name, author: who, bytes, modern, genres: addGenres(genres, name, who), views: seen(page) + (work ? seen(work) : 0) })
    }
    const versions = new Map()
    for (const [t, x] of texts) {
        const m = /^\s*\{\{\s*версії[^|}]*\|?([\s\S]*?)\}\}/i.exec(x)
        if (m) versions.set(t.replace(/\s*\([^)]*\)$/, ''), { page: t, author: /автор\s*=\s*([^\n|]*)/i.exec(m[1])?.[1].trim() })
        else if (!t.includes('/')) consider(t)
    }
    // Произведения внутри собраний сочинений: «Зібрання творів/13/Захар Беркут».
    for (const t of texts.keys()) {
        const v = t.includes('/') && versions.get(t.split('/').at(-1))
        if (v) consider(t, v.page.replace(/\s*\([^)]*\)$/, ''), v.author)
    }
    for (const b of found) { const v = versions.get(b.title); if (v) b.views = Math.max(b.views, seen(v.page) + seen(b.page)) }
    return dedupe(found)
}
const range = (a, b) => b >= a && b - a < 3000 ? Array.from({ length: b - a + 1 }, (_, i) => a + i) : []
const unescape = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&amp;/g, '&')

async function russian() {
    const seen = await views('ru')
    const byId = new Map(), size = new Map(), cats = new Map(), targets = new Map(), editions = new Map()
    for await (const l of sql('ruwikisource-latest-page.sql.gz')) {
        const m = /^\((\d+),0,'((?:[^'\\]|\\.)*)',0,[01],[\d.e-]+,'\d*',(?:'\d*'|NULL),\d+,(\d+)/.exec(l)
        if (!m) continue
        const t = unquote(m[2]), parts = t.split('/')
        size.set(parts[0], (size.get(parts[0]) ?? 0) + Number(m[3]))
        if (parts.length === 1) byId.set(m[1], t)
        else {
            const e = editions.get(parts[0]) ?? editions.set(parts[0], new Map()).get(parts[0])
            e.set(parts[1], (e.get(parts[1]) ?? 0) + Number(m[3]))
        }
    }
    for await (const l of sql('ruwikisource-latest-linktarget.sql.gz')) {
        const m = /^\((\d+),14,'((?:[^'\\]|\\.)*)'\)/.exec(l)
        if (m) targets.set(m[1], unquote(m[2]))
    }
    for await (const l of sql('ruwikisource-latest-categorylinks.sql.gz')) {
        const from = /^\((\d+),/.exec(l)?.[1], to = /,(\d+)\)[,;]$/.exec(l)?.[1]
        const t = from && byId.get(from), c = to && targets.get(to)
        if (t && c && !/^(Импорт|Страницы|Ссылка из|Викиданные|PD|\d+%|Статьи, содержащие)/.test(c)) cats.set(t, [...cats.get(t) ?? [], c])
    }
    // «Гоголь» → «Николай Васильевич Гоголь». Только для классиков: однофамилец хуже, чем одна фамилия.
    const people = new Map()
    for (const list of cats.values()) for (const c of list) {
        const s = c.split(' ').at(-1)
        if (!RU_CLASSICS.has(surnameOf(s)) || !/^\p{Lu}\p{Ll}+( \p{Lu}\p{Ll}+| фон| де| ван| дю){0,3} \p{Lu}[\p{L}-]+$/u.test(c) || NOT_A_PERSON.test(c)) continue
        const g = people.get(s) ?? people.set(s, new Map()).get(s)
        g.set(c, (g.get(c) ?? 0) + 1)
    }
    const fullName = surname => {
        const g = [...people.get(surname) ?? []].sort((a, b) => b[1] - a[1]), total = g.reduce((s, x) => s + x[1], 0)
        return surname === 'Чехов' ? 'Антон Павлович Чехов' : g[0]?.[1] >= total * 0.7 ? g[0][0] : surname
    }
    const found = []
    for (const t of byId.values()) {
        const m = /^(.+?)\s*\(([^()]*\p{Lu}[^()]*)\)$/u.exec(t)
        let bytes = size.get(t), page = t
        if (!m || bytes < MIN_BYTES || PAPER.test(t)) continue
        const c = cats.get(t) ?? []
        if (c.some(x => /^Списки (редакций|переводов)|многозначн/i.test(x))) {
            const best = [...editions.get(t) ?? []].filter(([n]) => !/ДО|дореф/.test(n)).sort((a, b) => b[1] - a[1])[0]
            if (!best || best[1] < MIN_BYTES) continue
            page = `${t}/${best[0]}`; bytes = best[1]
        }
        const surname = m[2].split('—').at(-1).split(/[;,]/)[0].trim()
        if (/^\d|^(ЭСБЕ|МЭСБЕ|ВЭ|БСЭ|ЕЭБЕ|РБС|ПБЭ|НЭС)/.test(surname)) continue
        const fiction = c.some(x => FICTION.test(x) && !/^(Критика|Литература о)/.test(x))
        const essay = c.some(x => /^(Статьи|Критика|Рецензии|Речи|Переписки|Публицистика|Некрологи|Предисловия|Ораторские|Заметки)/.test(x))
        const watched = seen(t)
        if (essay && !fiction && bytes < 150_000 && !watched) continue
        const last = surname.split(' ').at(-1)
        const author = c.filter(x => x.endsWith(` ${last}`) && x.split(' ').length <= 5 && /^\p{Lu}\p{Ll}+ /u.test(x) && !NOT_A_PERSON.test(x))[0] ?? fullName(surname)
        const genres = mapSubjects(c.filter(x => !/^(Литература о|Публикации|Критика|Литература \d|Переводы|Произведения)/.test(x) && x !== author), 4)
        if (RU_CLASSICS.has(surnameOf(author)) && (fiction || (!essay && !genres.includes('biography') && !/письм|дневник|записн|переписк|стать/i.test(t)))) genres.push('classic')
        if (!genres.length && !watched && bytes < 150_000) continue
        found.push({ lang: 'ru', page, title: m[1].replace(/[\s,.]+$/, ''), author, bytes, genres: addGenres(genres, m[1], author), views: watched })
    }
    return dedupe(found)
}

const [uk, ru] = await Promise.all([ukrainian(), russian()])
const rows = [...uk, ...ru].map(({ modern, ...r }) => r)
    // Одно стихотворение из школьной программы не должно вытеснять из «самых читаемых» целые книги.
    .map(r => ({ ...r, weight: Math.round(r.views * Math.min(1, r.bytes / 60_000)) }))
    .sort((a, b) => b.weight - a.weight || b.bytes - a.bytes).map(({ weight, ...r }) => r)
fs.writeFileSync(out, gzipSync(JSON.stringify({ at: new Date().toISOString().slice(0, 10), rows }), { level: 9 }))
console.log(`Готово: украинских ${uk.length}, русских ${ru.length}, файл ${Math.round(fs.statSync(out).size / 1024)} КБ`)
