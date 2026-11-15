// ADR-0042: opiekun grupy zarządza treścią swojej pielgrzymki.
// - news: opiekun czyta wszystkie aktualności swojej pielgrzymki, także szkice,
//   które właśnie dodał (dotąd widział wyłącznie opublikowane, więc jego wpis
//   znikał z listy).
// - pilgrimage_documents: opiekun czyta dokumenty i dodaje nowe w swojej
//   pielgrzymce; edycja i usuwanie zostają dla organizatora.
const GUARDIAN = '(@request.auth.role = "opiekun" && pilgrimage = @request.auth.assigned_pilgrimage)'
const NEWS_READ_OLD = `((${GUARDIAN}) && pilgrimage.status = "published" && is_published = true)`
const NEWS_READ_NEW = `(${GUARDIAN})`

migrate(
  (app) => {
    const news = app.findCollectionByNameOrId('news')
    if (news.listRule.indexOf(NEWS_READ_OLD) !== -1) {
      news.listRule = news.listRule.split(NEWS_READ_OLD).join(NEWS_READ_NEW)
    }
    if (news.viewRule.indexOf(NEWS_READ_OLD) !== -1) {
      news.viewRule = news.viewRule.split(NEWS_READ_OLD).join(NEWS_READ_NEW)
    }
    app.save(news)

    const docs = app.findCollectionByNameOrId('pilgrimage_documents')
    if (docs.listRule.indexOf('opiekun') === -1) docs.listRule = `${docs.listRule} || ${GUARDIAN}`
    if (docs.viewRule.indexOf('opiekun') === -1) docs.viewRule = `${docs.viewRule} || ${GUARDIAN}`
    if (docs.createRule.indexOf('opiekun') === -1) docs.createRule = `${docs.createRule} || ${GUARDIAN}`
    app.save(docs)
  },
  (app) => {
    const news = app.findCollectionByNameOrId('news')
    if (news.listRule.indexOf(NEWS_READ_NEW) !== -1) {
      news.listRule = news.listRule.split(NEWS_READ_NEW).join(NEWS_READ_OLD)
    }
    if (news.viewRule.indexOf(NEWS_READ_NEW) !== -1) {
      news.viewRule = news.viewRule.split(NEWS_READ_NEW).join(NEWS_READ_OLD)
    }
    app.save(news)

    const docs = app.findCollectionByNameOrId('pilgrimage_documents')
    docs.listRule = docs.listRule.split(` || ${GUARDIAN}`).join('')
    docs.viewRule = docs.viewRule.split(` || ${GUARDIAN}`).join('')
    docs.createRule = docs.createRule.split(` || ${GUARDIAN}`).join('')
    app.save(docs)
  },
)
