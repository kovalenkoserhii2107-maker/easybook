import { THEMES } from './themes.js'

export * from './themes.js'

const files = {
    ...import.meta.glob('../../../node_modules/@fontsource-variable/{literata,lora,merriweather,golos-text,geologica}/files/*-{latin,latin-ext,cyrillic}-wght-{normal,italic}.woff2', { eager: true, query: '?url', import: 'default' }),
    ...import.meta.glob('../../../node_modules/@fontsource/{pt-serif,pt-sans}/files/*-{latin,latin-ext,cyrillic}-{400,700}-{normal,italic}.woff2', { eager: true, query: '?url', import: 'default' }),
}
const RANGE = {
    latin: 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD',
    'latin-ext': 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+2113,U+2C60-2C7F,U+A720-A7FF',
    cyrillic: 'U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116',
}
export const FONTS = {
    literata: { name: 'Literata', stack: '"EB Literata", Georgia, serif' },
    'pt-serif': { name: 'PT Serif', stack: '"EB PT Serif", Georgia, serif' },
    lora: { name: 'Lora', stack: '"EB Lora", Georgia, serif' },
    merriweather: { name: 'Merriweather', stack: '"EB Merriweather", Georgia, serif' },
    'golos-text': { name: 'Golos', stack: '"EB Golos", system-ui, sans-serif' },
    'pt-sans': { name: 'PT Sans', stack: '"EB PT Sans", system-ui, sans-serif' },
    book: { name: 'Как в книге', stack: null },
}
/** @font-face выбранного шрифта: главы живут в отдельных фреймах и шрифтов страницы не видят. */
export function fontFaces(id) {
    return Object.entries(files).filter(([p]) => p.includes(`/${id}/files/`)).map(([p, href]) => {
        const [, subset, weight, style] = /-(latin-ext|latin|cyrillic)-(wght|400|700)-(normal|italic)\.woff2$/.exec(p)
        return `@font-face{font-family:"EB ${FONTS[id].name}";font-style:${style};font-weight:${weight === 'wght' ? '300 900' : weight};font-display:swap;src:url("${new URL(href, location.href).href}") format("woff2");unicode-range:${RANGE[subset]}}`
    }).join('\n')
}

export const MARGINS = { narrow: { name: 'Узкие', gap: 4, width: 820 }, normal: { name: 'Обычные', gap: 7, width: 680 }, wide: { name: 'Широкие', gap: 13, width: 540 } }

export function bookCss(s) {
    const t = THEMES[s.theme]
    const font = FONTS[s.font] ?? FONTS.literata
    const before = `
        ${font.stack ? fontFaces(s.font) : ''}
        html { font-family: Georgia, serif; }
        a:any-link { color: ${t.link}; }
    `
    const after = `
        html { color-scheme: ${t.dark ? 'dark' : 'light'}; --theme-bg-color: ${t.bg}; background: ${t.bg} !important; color: ${t.fg} !important; font-size: ${s.size}px !important; -webkit-text-size-adjust: none; text-size-adjust: none; }
        body { background: none !important; color: ${t.fg} !important; font-size: 1em !important; margin: 0 !important; padding: 0 !important; }
        body *:not(img):not(svg):not(svg *) { color: inherit !important; background-color: transparent !important; border-color: currentColor; }
        body a:any-link { color: ${t.link} !important; }
        ${font.stack ? `body, body *:not(pre):not(code):not(kbd):not(samp):not(svg *) { font-family: ${font.stack} !important; }` : ''}
        p, li, blockquote, dd, div { line-height: ${s.line} !important; }
        p, li, blockquote, dd { text-align: ${s.justify ? 'justify' : 'start'}; hyphens: ${s.justify ? 'auto' : 'manual'}; -webkit-hyphens: ${s.justify ? 'auto' : 'manual'}; hyphenate-limit-chars: 7 3 3; orphans: 2; widows: 2; overflow-wrap: break-word; }
        [align="center"], .center, .title p, .subtitle { text-align: center; }
        [align="right"] { text-align: right; }
        h1, h2, h3, h4, .title, .title p { hyphens: manual; -webkit-hyphens: manual; }
        h1 { font-size: 1.55em !important; } h2 { font-size: 1.35em !important; } h3 { font-size: 1.15em !important; }
        img, svg, video { max-width: 100% !important; object-fit: contain; }
        img { cursor: zoom-in; ${t.dark ? 'filter: brightness(.88);' : ''} }
        pre { white-space: pre-wrap !important; }
        table { max-width: 100%; }
    `
    return [before, after]
}
