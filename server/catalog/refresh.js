// Обновление каталога в отдельном потоке: разбор 80 тысяч записей не должен задерживать читателей.
import { DatabaseSync } from 'node:sqlite'
import path from 'node:path'
import { parentPort, workerData } from 'node:worker_threads'
import { request } from '../net.js'
import { gutenberg } from './gutenberg.js'
import { wikisource } from './wikisource.js'
import { searchText } from './text.js'

const DAY = 24 * 3600_000

export async function refresh(db, provider, force) {
    const key = `catalog:${provider.id}`
    const at = db.prepare('SELECT at FROM cache WHERE key = ?').get(key)?.at ?? 0
    if (!force && Date.now() - at < DAY - 3600_000) return
    const rows = await provider.load(request)
    if (!rows.length) throw new Error(`${provider.name}: каталог пуст`)
    const put = db.prepare('INSERT OR REPLACE INTO catalog VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    db.exec('BEGIN IMMEDIATE')
    try {
        db.prepare('DELETE FROM catalog WHERE source = ?').run(provider.id)
        for (const r of rows) put.run(r.source, r.id, r.language, r.title, r.author, ` ${r.genres.join(' ')} `, r.popularity, searchText(r.title, r.author))
        db.prepare("INSERT INTO cache VALUES (?, '{}', ?) ON CONFLICT(key) DO UPDATE SET at = excluded.at").run(key, Date.now())
        db.exec('COMMIT')
    } catch (e) {
        db.exec('ROLLBACK')
        throw e
    }
}

if (parentPort) {
    const db = new DatabaseSync(path.join(workerData.dataDir, 'easybook.db'))
    db.exec('PRAGMA busy_timeout = 10000')
    // Снимок Викитеки приходит вместе с программой, поэтому перечитываем его при каждом запуске.
    for (const [p, force] of [[wikisource, workerData.start], [gutenberg, false]]) await refresh(db, p, force).catch(e => parentPort.postMessage(`${p.name}: ${e.message}`))
    db.close()
}
