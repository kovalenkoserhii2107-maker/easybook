import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import fs from 'node:fs/promises'
import path from 'node:path'
import { UserError } from './zip.js'
import { textToChapters, guessLanguage } from './text.js'
import { firstPage } from './pdf.js'
import { buildEpub } from './epub-build.js'

const run = promisify(execFile)

/** DjVu → PDF со страницами и, если есть распознанный слой, текст для чтения. */
export async function convertDjvu(file, workDir, fallbackTitle) {
    const pdf = path.join(workDir, 'pages.pdf')
    const opts = { maxBuffer: 256 * 1024 * 1024, timeout: 240_000 }
    try {
        await run('ddjvu', ['-format=pdf', '-quality=75', file, pdf], opts)
    } catch (e) {
        if (e.code === 'ENOENT') throw new UserError('На сервере не установлен пакет djvulibre-bin, без него DjVu не открыть.')
        throw new UserError('DjVu повреждён, его не удалось прочитать.')
    }
    const { stdout } = await run('djvutxt', [file], opts).catch(() => ({ stdout: '' }))
    const text = stdout.replace(/^\s*\d{1,4}\s*$/gm, '')
    const pagesCount = stdout.split('\f').length
    const meta = { language: guessLanguage(text) }
    const data = await fs.readFile(pdf)
    const result = { meta, cover: await firstPage(data).catch(() => null), pages: { ext: 'pdf', data } }
    if (text.length / pagesCount > 200)
        result.flow = { ext: 'epub', data: buildEpub({ title: fallbackTitle, ...meta, chapters: textToChapters(text, fallbackTitle) }) }
    else result.note = 'Это скан без текстового слоя, поэтому книга открывается страницами.'
    return result
}
