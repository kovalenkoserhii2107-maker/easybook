import { store } from '../api.js'

export const THEMES = {
    white: { name: 'Белый', bg: '#ffffff', fg: '#1b1f22', dim: '#5f6a70', panel: '#f2f4f5', link: '#125163' },
    sepia: { name: 'Сепия', bg: '#f3e9d6', fg: '#3b2f23', dim: '#7a6a56', panel: '#eadfc8', link: '#7a3b12' },
    fog: { name: 'Туман', bg: '#dce1e3', fg: '#20272b', dim: '#56636a', panel: '#ced5d8', link: '#0f4a5b' },
    mint: { name: 'Зелёный', bg: '#dce9dc', fg: '#1f2e24', dim: '#546a5a', panel: '#cddecd', link: '#1d5a3a' },
    dusk: { name: 'Сумерки', bg: '#22303a', fg: '#c9d4da', dim: '#8fa0aa', panel: '#2c3c47', link: '#8fc7da', dark: true },
    night: { name: 'Ночь', bg: '#000000', fg: '#a9b0b4', dim: '#7d868b', panel: '#15191b', link: '#7fb4c5', dark: true },
}

const prefersDark = () => matchMedia('(prefers-color-scheme: dark)').matches
export const defaults = () => ({ theme: prefersDark() ? 'dusk' : 'white', font: 'literata', size: innerWidth < 600 ? 18 : 20, line: 1.5, margins: 'normal', justify: innerWidth >= 600, flow: 'paginated', zoom: 1 })
export const loadSettings = () => ({ ...defaults(), ...store.read('reader', {}) })
export const saveSettings = s => store.write('reader', s)
