import { upload, setState, getState, mergeBook, loadShelf, toast } from './api.js'
import { go } from './ui.jsx'

let seq = 0
export async function uploadFiles(files) {
    const list = [...files].map(file => ({ id: ++seq, file, name: file.name, done: 0 }))
    if (!list.length) return
    if (location.pathname !== '/') go('/')
    setState(s => ({ uploads: [...s.uploads, ...list] }))
    for (const u of list) {
        const patch = p => setState(s => ({ uploads: s.uploads.map(x => x.id === u.id ? { ...x, ...p } : x) }))
        try {
            const { book, duplicate } = await upload(u.file, done => patch({ done }))
            if (duplicate) toast(`«${book.title}» уже стоит на полке.`)
            mergeBook(book)
        } catch (e) {
            toast(`${u.name}: ${e.message}`)
        }
        setState(s => ({ uploads: s.uploads.filter(x => x.id !== u.id) }))
    }
    watchProcessing()
}

let watching = false
/** Пока сервер готовит книги, обновляем полку. */
export async function watchProcessing() {
    if (watching) return
    watching = true
    while (getState().books?.some(b => b.status === 'processing')) {
        await new Promise(r => setTimeout(r, 1200))
        await loadShelf().catch(() => {})
        if (getState().offline) break
    }
    watching = false
}
