import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import path from 'node:path'

export function openDb(dataDir) {
    fs.mkdirSync(path.join(dataDir, 'books'), { recursive: true })
    fs.mkdirSync(path.join(dataDir, 'tmp'), { recursive: true })
    const db = new DatabaseSync(path.join(dataDir, 'easybook.db'))
    db.exec(`
        PRAGMA journal_mode = WAL;
        PRAGMA foreign_keys = ON;
        PRAGMA busy_timeout = 5000;

        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY,
            login TEXT NOT NULL UNIQUE COLLATE NOCASE,
            password TEXT NOT NULL,
            created_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS sessions (
            token_hash TEXT PRIMARY KEY,
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            expires_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS books (
            id TEXT PRIMARY KEY,
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            sha TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'processing',
            error TEXT,
            note TEXT,
            title TEXT NOT NULL,
            author TEXT NOT NULL DEFAULT '',
            language TEXT NOT NULL DEFAULT '',
            description TEXT NOT NULL DEFAULT '',
            genres TEXT NOT NULL DEFAULT '[]',
            format TEXT NOT NULL,
            size INTEGER NOT NULL,
            original_file TEXT NOT NULL,
            flow_file TEXT,
            pages_file TEXT,
            cover_file TEXT,
            cover_ratio REAL,
            cover_rev INTEGER NOT NULL DEFAULT 0,
            source TEXT,
            source_id TEXT,
            added_at INTEGER NOT NULL,
            progress REAL NOT NULL DEFAULT 0,
            position TEXT,
            progress_at INTEGER,
            finished_at INTEGER,
            UNIQUE (user_id, sha)
        );
        CREATE INDEX IF NOT EXISTS books_user ON books(user_id);
        CREATE TABLE IF NOT EXISTS bookmarks (
            id TEXT PRIMARY KEY,
            book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
            position TEXT NOT NULL,
            fraction REAL NOT NULL,
            label TEXT NOT NULL DEFAULT '',
            excerpt TEXT NOT NULL DEFAULT '',
            created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS bookmarks_book ON bookmarks(book_id);
        CREATE TABLE IF NOT EXISTS cache (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL,
            at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS catalog (
            source TEXT NOT NULL,
            id TEXT NOT NULL,
            language TEXT NOT NULL,
            title TEXT NOT NULL,
            author TEXT NOT NULL,
            genres TEXT NOT NULL,
            popularity REAL NOT NULL,
            search TEXT NOT NULL,
            PRIMARY KEY (source, id)
        ) WITHOUT ROWID;
        CREATE INDEX IF NOT EXISTS catalog_popular ON catalog(language, popularity DESC);
    `)
    // Базы, созданные до появления этой колонки.
    if (!db.prepare("SELECT 1 FROM pragma_table_info('books') WHERE name = 'attempts'").get()) db.exec('ALTER TABLE books ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0')
    return db
}
