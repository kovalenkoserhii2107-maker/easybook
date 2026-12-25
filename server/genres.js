// Единый список жанров: по нему раскладываются и свои книги, и книги из библиотек.
// fb2 — коды жанров FictionBook, match — слова из тематических рубрик EPUB и каталогов,
// topic — рубрика Project Gutenberg.
export const GENRES = [
    { id: 'classic', name: 'Классика', topic: 'best books ever', fb2: /^(prose_classic|prose_rus_classic|literature_classics|prose_su_classics|literature_19|literature_18)/, match: /\bclassic|класси[кч]|класик/i },
    { id: 'prose', name: 'Проза', topic: 'domestic fiction', fb2: /^(prose|literature|story|novel|roman|short_story|great_story|essay)/, match: /literary fiction|domestic fiction|social life|short stories|psychological fiction|bildungsroman|проза|рассказ|повест|оповідан|роман(ы|и)?$/i },
    { id: 'detective', name: 'Детективы и триллеры', topic: 'detective', fb2: /^(det|thriller)/, match: /detective|mystery|crime|thriller|детектив|триллер|трилер/i },
    { id: 'scifi', name: 'Фантастика', topic: 'science fiction', fb2: /^(sf(?!_(fantasy|horror|mystic))|popadan)/, match: /science fiction|dystopia|time travel|space opera|научная фантастика|фантастика|антиутоп/i },
    { id: 'fantasy', name: 'Фэнтези', topic: 'fantasy', fb2: /^(sf_fantasy|fantasy|historical_fantasy|magic)/, match: /fantasy|magic|wizard|ф[эе]нтез[иі]/i },
    { id: 'adventure', name: 'Приключения', topic: 'adventure', fb2: /^(adv|adventure)/, match: /adventure|sea stories|pirates|western stories|приключ|пригод/i },
    { id: 'romance', name: 'О любви', topic: 'love stories', fb2: /^love/, match: /love stories|romance|courtship|любовн|о любви|любовн|кохан/i },
    { id: 'horror', name: 'Ужасы и мистика', topic: 'horror', fb2: /^(sf_horror|sf_mystic|horror)/, match: /horror|ghost|vampire|gothic|supernatural|occult|ужас|мистик|містик|жах/i },
    { id: 'history', name: 'История', topic: 'history', fb2: /^(sci_history|prose_history|military|prose_military|adv_history|det_history)/, match: /history|historical|war\b|истори|історі|військов|военн/i },
    { id: 'biography', name: 'Биографии и мемуары', topic: 'biography', fb2: /^(nonf_biography|biogr|nonf_publicism)/, match: /biograph|memoir|diaries|correspondence|биограф|мемуар|біограф|спогад/i },
    { id: 'children', name: 'Детям', topic: "children's literature", fb2: /^(child|children)/, match: /children|juvenile|young adult|детск|для детей|дитяч/i },
    { id: 'tales', name: 'Сказки и мифы', topic: 'fairy tales', fb2: /^(antique_myths|child_tale|folk|epic|antique)/, match: /fairy tale|folklore|mytholog|legends|fables|сказк|казк|миф|міф|легенд|фольклор|басн|байк/i },
    { id: 'poetry', name: 'Поэзия', topic: 'poetry', fb2: /^(poetry|child_verse|lyrics)/, match: /poetry|poems|sonnets|поэ[зм]|пое[зм]|стих|вірш/i },
    { id: 'drama', name: 'Пьесы', topic: 'drama', fb2: /^(dramaturgy|drama|comedy|tragedy)/, match: /drama\b|plays|tragedies|comedies|драматург|пьес|п.єс|драма/i },
    { id: 'humor', name: 'Юмор', topic: 'humor', fb2: /^(humor)/, match: /humou?r|satire|comic stories|юмор|гумор|сатир/i },
    { id: 'philosophy', name: 'Философия и религия', topic: 'philosophy', fb2: /^(sci_philosophy|religion|antique_east|sci_religion)/, match: /philosoph|religion|ethics|theology|stoic|spiritual|философ|філософ|религ|реліг/i },
    { id: 'psychology', name: 'Психология', topic: 'psychology', fb2: /^(sci_psychology|psy_|home_health|religion_self)/, match: /psycholog|self-help|self help|personal growth|психолог|саморазвит|саморозвит/i },
    { id: 'business', name: 'Бизнес', topic: 'economics', fb2: /^(sci_business|economics|popular_business|management|marketing)/, match: /business|economic|management|marketing|finance|entrepreneur|бизнес|бізнес|эконом|економ|менеджмент/i },
    { id: 'science', name: 'Наука и учёба', topic: 'science', fb2: /^(sci_|science|comp_|ref_|nonf_|computers)/, match: /science(?! fiction)|physics|mathematic|biology|technology|computer|programming|textbook|education|наук|физик|фізик|математ|учебник|підручник|программ/i },
    { id: 'art', name: 'Искусство', topic: 'art', fb2: /^(sci_culture|design|visual_arts|music|cinema|nonf_criticism)/, match: /\barts?\b|painting|music|architecture|photograph|design|искусств|мистецтв|музык|живопис/i },
    { id: 'travel', name: 'Путешествия', topic: 'travel', fb2: /^(adv_geo|geo)/, match: /travel|voyages|description and travel|путешеств|подорож/i },
    { id: 'home', name: 'Дом и увлечения', topic: 'cooking', fb2: /^home/, match: /cook|garden|hobb|sport|health|кулинар|кулінар|рецепт|садов|спорт/i },
    { id: 'comics', name: 'Комиксы', topic: null, fb2: /^(comics|manga)/, match: /comics|graphic novel|manga|комикс|комікс|манга/i },
]

const byId = new Map(GENRES.map(g => [g.id, g]))
export const genreById = id => byId.get(id)
export const cleanGenres = ids => [...new Set(ids)].filter(id => byId.has(id)).slice(0, 5)

export function mapSubjects(subjects) {
    const score = new Map()
    for (const raw of subjects ?? []) {
        const s = String(raw).trim()
        if (!s) continue
        for (const g of GENRES) {
            const isCode = /^[a-z]+(_[a-z0-9]+)*$/.test(s) && g.fb2.test(s)
            if (isCode || g.match.test(s)) score.set(g.id, (score.get(g.id) ?? 0) + (isCode ? 3 : 1))
        }
    }
    // «Проза» — слишком общий ярлык, если нашёлся точный.
    if (score.size > 1) score.delete('prose')
    return [...score].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([id]) => id)
}
