#!/usr/bin/env node
/**
 * Generuje 20 skonsolidowanych zadań (docs/backlog/zadania/) z 121 szczegółowych
 * specyfikacji w epikach (docs/backlog/epiki/).
 *
 * Po co: 121 osobnych issues to za dużo na start projektu. Zadania łączymy w większe
 * pakiety robocze, ale NIE tracimy szczegółów — każdy pakiet ma listę kontrolną
 * odwołującą się do identyfikatorów z epików, a epiki zostają jako rozwinięcie.
 *
 * Użycie: node scripts/generate-tasks.mjs
 */
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const EPICS = join(ROOT, 'docs', 'backlog', 'epiki')
const OUT = join(ROOT, 'docs', 'backlog', 'zadania')
mkdirSync(OUT, { recursive: true })

// --- wczytaj wszystkie zadania z epików ---
const info = new Map()
for (const f of readdirSync(EPICS)
  .filter((x) => /^E\d+-.*\.md$/.test(x))
  .sort()) {
  const raw = readFileSync(join(EPICS, f), 'utf8')
  const re = /^##\s+([A-Z]-?\d+[A-Za-z0-9-]*)\s*[—-]\s*(.+)$/gm
  const marks = []
  let m
  while ((m = re.exec(raw)) !== null)
    marks.push({ id: m[1].trim(), title: m[2].trim(), start: m.index, bodyStart: re.lastIndex })
  for (let i = 0; i < marks.length; i++) {
    const cur = marks[i]
    const end = i + 1 < marks.length ? marks[i + 1].start : raw.length
    const body = raw.slice(cur.bodyStart, end)
    info.set(cur.id, { id: cur.id, title: cur.title, epic: f.match(/^E\d+/)[0], body })
  }
}

// --- mapowanie: pakiet -> zadania szczegółowe ---
const PACKAGES = [
  {
    id: 'Z-01',
    epic: 'E1',
    warstwa: ['backend'],
    sec: true,
    title: 'Backend PocketBase w Dockerze: obraz, migracje 14 kolekcji, reguły dostępu z testami negatywnymi',
    tasks: ['B-01', 'B-02', 'B-03', 'B-04', 'B-05', 'B-06'],
    cel: 'Powstaje działający backend: własny obraz Docker z przypiętym PocketBase 0.40.5, komplet kolekcji zgodnych z modelem danych oraz reguły dostępu rozdzielające dane między pielgrzymkami.',
    plus: 'To fundament całego systemu — bez tego zadania żadna aplikacja nie ma z czym rozmawiać. Reguły dostępu są tu najważniejsze: błąd w nich oznacza, że pielgrzym jednej pielgrzymki widzi dane innej.',
  },
  {
    id: 'Z-02',
    epic: 'E1',
    warstwa: ['backend'],
    sec: true,
    title: 'Logowanie OTP na e-mail: rejestracja konta, limity wysyłki, szablony i SMTP',
    tasks: ['B-07', 'B-08', 'B-09'],
    cel: 'Działa pełny przepływ logowania kodem z e-maila: konto powstaje przy pierwszym żądaniu kodu, limity per adres chronią przed nadużyciem, a treść wiadomości jest bezpieczna i zrozumiała.',
    plus: 'PocketBase nie tworzy konta przy żądaniu kodu, a wbudowany limiter jest domyślnie wyłączony i kluczuje po IP — oba braki domykamy własnymi hookami.',
  },
  {
    id: 'Z-03',
    epic: 'E1',
    warstwa: ['backend'],
    sec: true,
    title: 'Zapis na pielgrzymkę: walidacje, rejestr dostępu RODO, seed i testy migracji',
    tasks: ['B-10', 'B-11', 'B-12', 'B-13', 'B-14'],
    cel: 'Zapis na pielgrzymkę przechodzi przez komplet walidacji, każdy dostęp do danych osobowych trafia do rejestru, a środowisko odtwarza się z seeda i daje się wyeksportować.',
    plus: 'Domykamy tu wymagania RODO (rejestr dostępu, eksport danych) oraz bezpieczeństwo migracji — migracja, która nie przechodzi na czystej bazie, blokuje merge.',
  },
  {
    id: 'Z-04',
    epic: 'E2',
    warstwa: ['frontend'],
    sec: false,
    title: 'Aplikacja pielgrzyma: szkielet, router, motyw i trzy biblioteki wspólne',
    tasks: ['F-01', 'F-02', 'F-03', 'F-04', 'F-05'],
    cel: 'Powstaje szkielet aplikacji pielgrzyma — Vite 7, TypeScript strict, Vuetify 4, router w trybie history — oraz trzy paczki wspólne: typy domenowe, klient API i motyw.',
    plus: 'Bez paczek wspólnych każdy frontend zdefiniowałby własne typy i własny motyw, co przy dwóch aplikacjach kończy się rozjazdem wyglądu i kontraktów.',
  },
  {
    id: 'Z-05',
    epic: 'E2',
    warstwa: ['frontend'],
    sec: false,
    title: 'Warstwa danych offline, sesja i wybór pielgrzymki',
    tasks: ['F-06', 'F-08', 'F-09'],
    cel: 'Dane są dostępne natychmiast z cache, sesja odtwarza się po odświeżeniu strony, a użytkownik świadomie wybiera pielgrzymkę i widzi ten wybór przez cały czas pracy.',
    plus: 'Wzorzec stale-while-revalidate pochodzi z działającego prototypu i zostaje zachowany — dokładamy wersjonowanie cache i jawny stan błędu, których prototyp nie miał.',
  },
  {
    id: 'Z-06',
    epic: 'E2',
    warstwa: ['frontend', 'backend'],
    sec: true,
    title: 'Logowanie, zapis na pielgrzymkę i konto pielgrzyma',
    tasks: ['F-07', 'F-10', 'F-11'],
    cel: 'Pielgrzym zakłada konto kodem z e-maila, zapisuje się na wybraną pielgrzymkę wraz ze zgodami RODO i zarządza własnymi danymi.',
    plus: 'To najważniejsza ścieżka użytkownika w systemie — starsza osoba na telefonie musi ją przejść bez pomocy. Kod wysłany pozostaje ważny po odświeżeniu strony.',
  },
  {
    id: 'Z-07',
    epic: 'E2',
    warstwa: ['frontend'],
    sec: false,
    title: 'Treści pielgrzymki: plan, wydarzenia, modlitwy i śpiewnik',
    tasks: ['F-12', 'F-13', 'F-14', 'F-15', 'F-16'],
    cel: 'Plan dnia, szczegóły wydarzeń, modlitwy i śpiewnik z diagramami chwytów czytają dane z backendu, a nie ze statycznych plików JSON.',
    plus: 'W prototypie modlitwy i słownik chwytów były importowane wprost w widokach, więc nie dało się ich zaktualizować bez nowego builda aplikacji.',
  },
  {
    id: 'Z-08',
    epic: 'E2',
    warstwa: ['frontend', 'backend'],
    sec: false,
    title: 'Mapa, punkty, kontakt i dostępność WCAG 2.1 AA',
    tasks: ['F-17', 'F-18', 'F-19', 'F-21'],
    cel: 'Mapa pokazuje punkty z backendu, zapisane punkty usuwa się z potwierdzeniem, treści informacyjne pochodzą z bazy, a aplikacja spełnia WCAG 2.1 AA.',
    plus: 'Popupy mapy trzeba escapować — dziś składają HTML przez interpolację, co po podłączeniu backendu staje się podatnością stored XSS. Dostępność jest wymogiem prawnym dla instytucji publicznej.',
  },
  {
    id: 'Z-09',
    epic: 'E2',
    warstwa: ['frontend'],
    sec: false,
    title: 'Ustawienia użytkownika i wielojęzyczność (i18n)',
    tasks: ['F-20', 'F-22'],
    cel: 'Użytkownik ustawia motyw, duży tekst i język, a wszystkie teksty interfejsu przechodzą przez warstwę tłumaczeń z poprawną polską liczbą mnogą.',
    plus: 'Tryb dużego tekstu w prototypie nie skaluje tagów ani chipów, więc osoby słabowidzące nie mają z niego pożytku. i18n od pierwszego commita jest tańsze niż ekstrakcja tekstów później.',
  },
  {
    id: 'Z-10',
    epic: 'E3',
    warstwa: ['frontend'],
    sec: false,
    title: 'Panel organizatora: szkielet, guard roli i kontekst pielgrzymki',
    tasks: ['E3-01', 'E3-02', 'E3-03'],
    cel: 'Panel działa pod /admin/, wpuszcza wyłącznie rolę admin i zawsze pokazuje, na której pielgrzymce pracuje organizator.',
    plus: 'Widoczny kontekst pielgrzymki nie jest kosmetyką — chroni przed edycją listy uczestników niewłaściwej pielgrzymki.',
  },
  {
    id: 'Z-11',
    epic: 'E3',
    warstwa: ['frontend'],
    sec: false,
    title: 'Tabela uczestników i edycja rekordu',
    tasks: ['E3-04', 'E3-05'],
    cel: 'Organizator widzi listę uczestników swojej pielgrzymki z paginacją, sortowaniem i filtrowaniem po stronie serwera oraz edytuje rekord uczestnika.',
    plus: 'To odpowiednik widoku Airtable, o który prosił właściciel produktu — realizowany na VDataTableServer, bez pisania własnej tabeli od zera.',
  },
  {
    id: 'Z-12',
    epic: 'E3',
    warstwa: ['frontend', 'backend'],
    sec: false,
    title: 'Zarządzanie pielgrzymkami, grupami, użytkownikami, treściami i zgodami RODO',
    tasks: ['E3-06', 'E3-07', 'E3-08', 'E3-09', 'E3-10', 'E3-11', 'E3-12', 'E3-13', 'E3-14'],
    cel: 'Organizator zakłada pielgrzymki, dzieli uczestników na grupy, publikuje treści, obsługuje zgody i żądania usunięcia danych, eksportuje listę uczestników i nadaje rolę admin.',
    plus: 'Usunięcie pielgrzymki kaskadowo usuwa dane osobowe, więc wymaga potwierdzenia w interfejsie. Rejestr dostępu i eksport realizują obowiązki RODO wprost w panelu, zamiast procedury mailowej.',
  },
  {
    id: 'Z-13',
    epic: 'E4',
    warstwa: ['frontend', 'infrastruktura'],
    sec: false,
    title: 'PWA: service worker, tryb offline i aktualizacje',
    tasks: ['P-01', 'P-02', 'P-03', 'P-04', 'P-05'],
    cel: 'Aplikacja instaluje się jako PWA, działa bez sieci (łącznie z fontami i ikonami), kolejkuje zapisy wykonane offline i informuje o nowej wersji.',
    plus: 'Ręczny service worker prototypu pomija żądania cross-origin, więc offline nie działa dla Poppins i Material Symbols. Zastępujemy go Workboxem.',
  },
  {
    id: 'Z-14',
    epic: 'E4',
    warstwa: ['frontend', 'infrastruktura'],
    sec: false,
    title: 'Wydajność i manifest: budżety, optymalizacja startu, pomiar',
    tasks: ['P-06', 'P-07', 'P-08', 'P-09', 'P-10'],
    cel: 'Aplikacja startuje w budżecie (initial JS poniżej 250 kB gzip, LCP poniżej 2,5 s na 4G), manifest PWA jest kompletny, a wyniki są mierzone i raportowane.',
    plus: 'Wymaganie właściciela produktu brzmi „renderować UI z minimalnym poślizgiem” — bez pomiaru w CI to życzenie, nie wymaganie.',
  },
  {
    id: 'Z-15',
    epic: 'E8',
    warstwa: ['backend'],
    sec: true,
    title: 'RODO w działaniu, bezpieczeństwo aplikacji i ochrona danych osobowych',
    tasks: [
      'R-01',
      'R-02',
      'R-03',
      'R-04',
      'R-05',
      'R-06',
      'R-07',
      'R-08',
      'R-09',
      'R-10',
      'R-11',
      'R-12',
      'R-13',
      'R-14',
    ],
    cel: 'Rejestr czynności przetwarzania jest kompletny, zgody są zbierane i wersjonowane, retencja działa automatycznie, a aplikacja jest utwardzona: CSP, ochrona przed XSS, limity OTP, brak enumeracji kont.',
    plus: 'Uwaga na kolejność: zadanie R-10 (wybór dostawcy e-mail zgodnego z RODO) jest BLOKADĄ uruchomienia produkcji — bez podpisanej umowy powierzenia produkcja nie startuje.',
  },
  {
    id: 'Z-16',
    epic: 'E7',
    warstwa: ['infrastruktura'],
    sec: true,
    title: 'CI/CD, Docker Compose, Caddy i wdrożenie z rollbackiem',
    tasks: [
      'D-01',
      'D-02',
      'D-03',
      'D-04',
      'D-05',
      'D-06',
      'D-07',
      'D-08',
      'D-09',
      'D-10',
      'D-11',
      'D-12',
      'D-13',
      'D-14',
    ],
    cel: 'Cała aplikacja wstaje jednym poleceniem docker compose up, każdy Pull Request przechodzi bramkę jakości, wdrożenie na tag wykonuje backup i smoke test, a niepowodzenie cofa się automatycznie.',
    plus: 'Panel diagnostyczny PocketBase /_/ ignoruje reguły dostępu, więc musi być zablokowany publicznie. Praca obejmuje też workflowy na GitHubie — to operacje zapisujące na zdalnym repozytorium, więc zgodnie z AGENTS.md § 3 wymagają jawnej zgody człowieka.',
  },
  {
    id: 'Z-17',
    epic: 'E7',
    warstwa: ['infrastruktura'],
    sec: true,
    title: 'Backup, odtworzenie, monitoring i dokumentacja operacyjna',
    tasks: ['D-15', 'D-16', 'D-17', 'D-18'],
    cel: 'Backup jest dwuwariantowy i szyfrowany z retencją, odtworzenie jest przećwiczone, monitoring ma nazwanego odbiorcę alertów, a runbook opisuje każdą procedurę.',
    plus: 'PocketBase 0.40.5 NIE ma podkomendy backup — dlatego kopiujemy dwoma niezależnymi metodami. Nietestowany backup nie jest backupem.',
  },
  {
    id: 'Z-18',
    epic: 'E6',
    warstwa: ['jakosc'],
    sec: false,
    title: 'Testy: jednostkowe, integracyjne, reguły dostępu, E2E i dostępność',
    tasks: [
      'T-01',
      'T-02',
      'T-03',
      'T-04',
      'T-05',
      'T-06',
      'T-07',
      'T-08',
      'T-09',
      'T-10',
      'T-11',
      'T-12',
      'T-13',
      'T-14',
      'T-15',
      'T-16',
    ],
    cel: 'Powstaje piramida testów z ADR-0006 i staje się bramką, która nie przepuszcza regresji w regułach dostępu, migracjach i przepływie OTP.',
    plus: 'Najważniejszy jest test negatywny reguł dostępu: użytkownik A nie może zobaczyć danych użytkownika B ani treści innej pielgrzymki. Zadanie jest duże, ale dzieli się naturalnie na warstwy — realizuj je warstwami, nie jednym Pull Requestem.',
  },
  {
    id: 'Z-20',
    epic: 'E5',
    warstwa: ['backend', 'frontend'],
    sec: false,
    title: 'Kalendarz (feed iCal) i powiadomienia push o zmianie planu',
    tasks: ['C-01', 'C-02', 'C-03'],
    cel: 'Pielgrzym subskrybuje plan pielgrzymki w kalendarzu telefonu i dostaje powiadomienie, gdy plan się zmieni.',
    plus: 'UWAGA: zadanie C-03 wymaga zatwierdzenia nowego ADR-0012 PRZED implementacją — dodaje kolekcję i nowy cel przetwarzania danych osobowych. Feed iCal musi działać bez logowania (kalendarze w telefonach nie obsługują OTP), dlatego używa nieodgadywalnego tokenu w adresie.',
  },
  {
    id: 'Z-19',
    epic: 'E9',
    warstwa: ['dokumentacja'],
    sec: false,
    title: 'Dokumentacja, onboarding i przewodniki użytkownika',
    tasks: ['N-01', 'N-02', 'N-03', 'N-04', 'N-05', 'N-06', 'N-07', 'N-08', 'N-09', 'N-10'],
    cel: 'Nowa osoba uruchamia projekt w 5 minut, architektura i model danych są opisane, API ma wykonywalne przykłady, a organizator dostaje przewodnik bez żargonu.',
    plus: 'Dokumentacja jest produktem, nie dodatkiem — bez niej każde kolejne zadanie zaczyna się od czytania kodu od zera.',
  },
]

const byId = (id) => {
  const t = info.get(id)
  if (!t) throw new Error('Nie znaleziono zadania ' + id + ' w epikach')
  return t
}

// Kolejność faz. Pakiet z fazy N zależy od WSZYSTKICH pakietów z faz wcześniejszych.
//
// Dlaczego nie liczymy zależności wprost z zadań szczegółowych: zadania w epikach
// są splecione (np. testy reguł dostępu potrzebują hooka OTP, a hook OTP potrzebuje
// kolekcji użytkowników), więc relacja na poziomie pakietów zawiera cykle.
// W praktyce liczy się kolejność obszarów, a zależności wewnątrz pakietu
// pilnuje lista kontrolna i epik.
// Testy (E6) celowo na końcu: testują cały system, więc muszą powstać po nim.
// Dokumentacja (E9) po testach, bo opisuje stan, który testy potwierdzają.
const PHASES = { E1: 1, E2: 2, E3: 3, E4: 4, E5: 5, E7: 6, E8: 7, E6: 8, E9: 9 }

const packageDeps = (p) => {
  const mine = PHASES[p.epic]
  return PACKAGES.filter((o) => o.id !== p.id && PHASES[o.epic] < mine).map((o) => o.id)
}

const written = []
for (const p of PACKAGES) {
  const tasks = p.tasks.map(byId)
  const body = []
  body.push('# ' + p.id + ' — ' + p.title)
  body.push('')
  body.push('- **Cel zadania:** ' + p.cel)
  body.push('- **Dlaczego w tej formie:** ' + p.plus)
  const deps = packageDeps(p)
  body.push('- **Faza (epik źródłowy):** ' + p.epic + ' (faza ' + PHASES[p.epic] + ' z 9)')
  body.push('- **Warstwa:** ' + p.warstwa.join(', '))
  if (p.sec)
    body.push(
      '- **Bezpieczeństwo:** tak — zadanie dotyka uwierzytelniania, danych osobowych albo utwardzenia aplikacji',
    )
  body.push('- **Zależy od:** ' + (deps.length ? deps.join(', ') : '—'))
  body.push('- **Rozmiar:** L (pakiet zbiorczy — realizuj warstwami)')
  body.push('- **Zadania szczegółowe w środku:** ' + p.tasks.length)
  body.push('')
  body.push('## Zakres — lista kontrolna')
  body.push('')
  body.push(
    'Zadanie obejmuje wszystkie poniższe pozycje. Każda ma pełną specyfikację (kroki, pliki, testy, dowód wykonania) w pliku epiku ' +
      p.epic +
      '.',
  )
  body.push('')
  for (const t of tasks) {
    body.push('- [ ] **' + t.id + '** — ' + t.title)
  }
  body.push('')
  body.push('## Jak to zrobić')
  body.push('')
  body.push(
    '1. Otwórz plik `docs/backlog/epiki/' +
      p.epic +
      '-*.md` i znajdź sekcję pierwszego zadania z listy powyżej (`## ' +
      p.tasks[0] +
      ' — ...`).',
  )
  body.push(
    '2. Wykonaj je zgodnie z jego krokami, testami i kryteriami akceptacji. Zapisz wynik w komentarzu do tego issue.',
  )
  body.push(
    '3. Powtórz dla kolejnych zadań z listy, zachowując ich kolejność (zależności między nimi są opisane w epiku).',
  )
  body.push(
    '4. Gdy wszystkie pozycje są odhaczone, uruchom bramkę jakości z `AGENTS.md` § 9 i wklej wynik do issue.',
  )
  body.push('')
  body.push(
    '> Zadanie jest duże celowo — łączy spójny obszar pracy. Realizuj je **warstwami**, commitując po każdym szczegółowym zadaniu.',
  )
  body.push(
    '> Jeśli któreś szczegółowe zadanie okaże się zbyt duże, rozbij je na dwa nowe issues i podlinkuj tutaj.',
  )
  body.push('')
  body.push('## Kryteria akceptacji')
  body.push('')
  body.push('- [ ] Wszystkie pozycje z listy kontrolnej są zrealizowane i odhaczone.')
  body.push(
    '- [ ] Każda pozycja ma wklejony dowód wykonania (polecenie i jego wynik), zgodnie z sekcją „Dowód wykonania” w epiku.',
  )
  body.push(
    '- [ ] `npm run lint`, `npm run typecheck`, `npm run test` i `npm run build` przechodzą (wklejony wynik).',
  )
  body.push('- [ ] `npm run backlog:validate` przechodzi bez błędów.')
  body.push(
    '- [ ] Żadna pozycja nie została pominięta po cichu — jeśli coś odłożono, jest na to osobne issue z linkiem tutaj.',
  )
  body.push('')
  body.push('## Dowód wykonania (wymagany w PR)')
  body.push('')
  body.push('- Zrzut ekranu lub wklejony wynik dla każdej pozycji listy kontrolnej.')
  body.push('- Wynik bramki jakości (`lint`, `typecheck`, `test`, `build`) — fragment wyjścia, nie opis.')
  body.push('- Lista plików zmienionych w ramach zadania (`git diff --stat`).')
  body.push('')
  const file = join(OUT, p.id + '.md')
  writeFileSync(file, body.join('\n') + '\n', 'utf8')
  written.push({ id: p.id, epic: p.epic, title: p.title, count: p.tasks.length })
}

console.log('zapisanych pakietów: ' + written.length)
let sum = 0
for (const w of written) {
  sum += w.count
  console.log(
    '  ' + w.id + '  [' + w.epic + ']  ' + w.count + ' zadan szczegolowych  ' + w.title.slice(0, 60),
  )
}
console.log('zadan szczegolowych razem: ' + sum)
console.log('zadan szczegolowych w epikach: ' + info.size)
if (sum !== info.size) {
  console.log('UWAGA: liczba sie nie zgadza — jakies zadanie nie trafilo do zadnego pakietu!')
  process.exit(1)
}
