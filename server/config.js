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
    // Первый аккаунт создаётся свободно, остальные — только с этим кодом.
    inviteCode: process.env.INVITE_CODE ?? '',
    // За обратным прокси (Fly, nginx, Caddy) адрес клиента берётся из заголовка.
    trustProxy: process.env.TRUST_PROXY === '1',
    // OFFLINE=1: сервер никуда не ходит, работают только свои книги и уже загруженный каталог.
    offline: process.env.OFFLINE === '1',
    googleBooksKey: process.env.GOOGLE_BOOKS_KEY ?? '',
}
