// Migracja: komplet regul dostepu dla wszystkich kolekcji (B-06).
// Zrodlo prawdy: docs/architecture/model-danych.md § 4 (tabela regul) oraz
// docs/backlog/epiki/E1-fundament-backend.md B-06 krok 2.
//
// Reguly sa FILTRAMI TEKSTOWYMI - literowka w nich nie wywala aplikacji, tylko
// cicho przepuszcza dane. Kazdy string ponizej ma test negatywny w
// tests/integration/ (patrz apps/api/README.md, tabela "kolekcja -> regulka").
//
// Reguly w czystej bazie sa `null` (tylko superuser). Ten plik otwiera je raz,
// w jednym miejscu, zeby dalo sie je przejrzec i przetestowac w calosci.
//
// KLUCZE W TABLICY `RULES` NAZYWANE SA TAK SAMO JAK POLA KOLEKCJI
// POCKETBASE (listRule, viewRule, createRule, updateRule, deleteRule).
// Powod: runtime JS PocketBase 0.40.5 NIE AKCEPTUJE slow kluczowych po
// kropce na zwyklych obiektach (`rules.delete` wywala migracje błędem
// składniowym "Unexpected identifier"). Weryfikacja: 0.40.5, czysta baza.
//
// LUKA MODELU (dokumentacja: apps/api/README.md § "Luka: organizator <-> pielgrzymka",
// docs/backlog/README.md § 2.4 poz. 12): model nie ma relacji przypisania
// organizatora do pielgrzymki, wiec rola `admin` widzi WSZYSTKIE pielgrzymki.
// To jest najbezpieczniejsza regula zgodna z tabela modelu (admin -> "wszystko")
// i jednocześnie jawnie udokumentowana luka, do zamkniecia nowym ADR-em.

const ADMIN = '@request.auth.role = "admin"'
const AUTHED = '@request.auth.id != ""'
const ANON = '@request.auth.id = ""'

const RULES = {
  users: {
    listRule: `id = @request.auth.id`,
    viewRule: `id = @request.auth.id`,
    createRule: ``,
    updateRule: `id = @request.auth.id || ${ADMIN}`,
    deleteRule: `id = @request.auth.id || ${ADMIN}`,
  },
  pilgrimages: {
    listRule: `status = "published" || ${ADMIN}`,
    viewRule: `status = "published" || ${ADMIN}`,
    createRule: ADMIN,
    updateRule: ADMIN,
    deleteRule: ADMIN,
  },
  groups: {
    listRule: `pilgrimage.status = "published" || ${ADMIN}`,
    viewRule: `pilgrimage.status = "published" || ${ADMIN}`,
    createRule: ADMIN,
    updateRule: ADMIN,
    deleteRule: ADMIN,
  },
  participants: {
    listRule: `(${AUTHED} && user = @request.auth.id) || ${ADMIN}`,
    viewRule: `(${AUTHED} && user = @request.auth.id) || ${ADMIN}`,
    createRule: `(${AUTHED} && user = @request.auth.id) || (${ANON} && user = "" && pilgrimage.status = "published" && pilgrimage.enrollment_open = true) || ${ADMIN}`,
    updateRule: `(${AUTHED} && user = @request.auth.id && status != "cancelled") || ${ADMIN}`,
    deleteRule: ADMIN,
  },
  songs: {
    listRule: `(pilgrimage.status = "published" && is_published = true) || ${ADMIN}`,
    viewRule: `(pilgrimage.status = "published" && is_published = true) || ${ADMIN}`,
    createRule: ADMIN,
    updateRule: ADMIN,
    deleteRule: ADMIN,
  },
  prayers: {
    listRule: `(pilgrimage.status = "published" && is_published = true) || ${ADMIN}`,
    viewRule: `(pilgrimage.status = "published" && is_published = true) || ${ADMIN}`,
    createRule: ADMIN,
    updateRule: ADMIN,
    deleteRule: ADMIN,
  },
  plan_days: {
    listRule: `(pilgrimage.status = "published" && is_published = true) || ${ADMIN}`,
    viewRule: `(pilgrimage.status = "published" && is_published = true) || ${ADMIN}`,
    createRule: ADMIN,
    updateRule: ADMIN,
    deleteRule: ADMIN,
  },
  events: {
    listRule: `(pilgrimage.status = "published" && day.is_published = true) || ${ADMIN}`,
    viewRule: `(pilgrimage.status = "published" && day.is_published = true) || ${ADMIN}`,
    createRule: ADMIN,
    updateRule: ADMIN,
    deleteRule: ADMIN,
  },
  map_points: {
    listRule: `(pilgrimage.status = "published" && is_published = true) || ${ADMIN}`,
    viewRule: `(pilgrimage.status = "published" && is_published = true) || ${ADMIN}`,
    createRule: ADMIN,
    updateRule: ADMIN,
    deleteRule: ADMIN,
  },
  user_points: {
    listRule: `user = @request.auth.id`,
    viewRule: `user = @request.auth.id`,
    createRule: `user = @request.auth.id`,
    updateRule: `user = @request.auth.id`,
    deleteRule: `user = @request.auth.id`,
  },
  favorites: {
    listRule: `user = @request.auth.id`,
    viewRule: `user = @request.auth.id`,
    createRule: `user = @request.auth.id`,
    updateRule: `user = @request.auth.id`,
    deleteRule: `user = @request.auth.id`,
  },
  push_subscriptions: {
    listRule: `user = @request.auth.id`,
    viewRule: `user = @request.auth.id`,
    createRule: `user = @request.auth.id`,
    updateRule: `user = @request.auth.id`,
    deleteRule: `user = @request.auth.id`,
  },
  access_logs: {
    listRule: ADMIN,
    viewRule: ADMIN,
    createRule: null,
    updateRule: null,
    deleteRule: null,
  },
  email_messages: {
    listRule: ADMIN,
    viewRule: ADMIN,
    createRule: null,
    updateRule: ADMIN,
    deleteRule: ADMIN,
  },
}

migrate(
  (app) => {
    for (const name of Object.keys(RULES)) {
      const collection = app.findCollectionByNameOrId(name)
      const rules = RULES[name]
      collection.listRule = rules.listRule
      collection.viewRule = rules.viewRule
      collection.createRule = rules.createRule
      collection.updateRule = rules.updateRule
      collection.deleteRule = rules.deleteRule
      app.save(collection)
    }
  },
  (app) => {
    for (const name of Object.keys(RULES)) {
      const collection = app.findCollectionByNameOrId(name)
      collection.listRule = null
      collection.viewRule = null
      collection.createRule = null
      collection.updateRule = null
      collection.deleteRule = null
      app.save(collection)
    }
  },
)
