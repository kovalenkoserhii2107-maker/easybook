import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export const config = {
    root,
    port: Number(process.env.PORT ?? 3000),
    host: process.env.HOST ?? '0.0.0.0',
    dataDir: path.resolve(process.env.DATA_DIR ?? path.join(root, 'data')),
    distDir: path.join(root, 'dist'),
    maxUploadBytes: Number(process.env.MAX_UPLOAD_MB ?? 300) * 1024 * 1024,
    // Код для создания аккаунтов. Без него можно создать только самый первый.
    inviteCode: process.env.INVITE_CODE ?? '',
    // За обратным прокси (nginx, Caddy, Fly) адрес клиента берётся из заголовка. Верим только ближайшему прокси.
    trustProxy: process.env.TRUST_PROXY === '1' && ((_, hop) => hop === 0),
    onFly: !!process.env.FLY_APP_NAME,
    // OFFLINE=1: сервер никуда не ходит, работают только свои книги и уже загруженный каталог.
    offline: process.env.OFFLINE === '1',
    googleBooksKey: process.env.GOOGLE_BOOKS_KEY ?? '',
}
