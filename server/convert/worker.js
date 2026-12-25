import { parentPort, workerData } from 'node:worker_threads'
import { ingest } from './index.js'
import { UserError } from './zip.js'

try {
    parentPort.postMessage({ ok: await ingest(workerData) })
} catch (e) {
    if (!(e instanceof UserError)) console.error(`Не удалось разобрать файл: ${e?.stack ?? e}`)
    parentPort.postMessage({ error: e instanceof UserError ? e.message : 'Файл повреждён или устроен необычно, прочитать его не удалось.' })
}
