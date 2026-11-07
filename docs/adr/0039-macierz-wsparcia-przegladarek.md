# ADR-0039: Macierz wsparcia przeglądarek (floor Quasara 2.35.2)

- **Status:** Zatwierdzony
- **Data:** 2026-11-07
- **Decydenci:** właściciel produktu (decyzja końcowa, w tym próg minSdk)
- **Dotyczy:** `.browserslistrc`, `apps/web/vite.config.ts`, `apps/admin/vite.config.ts`, issue #307

## Kontekst

Quasar 2.35.2 kompiluje pakiet `quasar` dla **Baseline Widely Available**, a dokumentacja
Quasar (`start/browser-support`, zweryfikowana w zainstalowanych pakietach przez narzędzia
dokumentacji Quasar) podaje bieżące minima:

| Przeglądarka | Minimum |
| --- | --- |
| Google Chrome (desktop i Android) | 121 |
| Microsoft Edge | 121 |
| Mozilla Firefox (desktop i Android) | 123 |
| Apple Safari (macOS i iOS) | 17.2 |

Uwaga o weryfikacji: `node_modules/quasar/package.json` (2.35.2) **nie deklaruje pola
`browserslist`** ani minimów przeglądarek — floor pochodzi z dokumentacji Quasar, nie
z metadanych paczki. Powyższa tabela to jej wierny odpis.

Stan repo (zweryfikowany na kodzie, 2026-11-07):

1. `apps/web/vite.config.ts` ustawia `build.target: 'es2022'`, czyli jawny target
   niezależny od browserslist.
2. `apps/admin/vite.config.ts` nie ustawia `build.target` (domyślny target Vite).
3. Brak pliku `.browserslistrc` i brak pola `browserslist` w `package.json`,
   `apps/web/package.json` i `apps/admin/package.json`.
4. Brak pluginów czytających browserslist: brak autoprefixera, brak
   `@vitejs/plugin-legacy`, brak konfiguracji PostCSS. Deklaracja wsparcia jest
   więc czysto informacyjna — **zero wpływu na build**.

Ryzyko Android (poza zakresem zmiany tego ADR-a, do decyzji człowieka): domyślny
`MIN_SDK_VERSION` w `cordova-android` 15.1.0 to **24** (Android 7.0) — wartość
z `src-cordova/platforms/android/cdv-gradle-config.json` (generowana, nie wersjonowana
decyzja repo; `config.xml` nie ustawia minSdk). Urządzenia z API 24–28 mogą nie
otrzymać WebView opartego na Chromium 121, więc część urządzeń dopuszczonych przez
minSdk 24 znajdzie się **poniżej flooru Quasara**. To ryzyko opisujemy, ale progu
nie zmieniamy — ten ADR jest dokumentacyjny.

## Decyzja

Proponujemy przyjąć macierz wsparcia przeglądarek równą floorowi Quasara 2.35.2
(Chrome/Edge 121, Firefox 123, Safari/iOS 17.2) i zapisać ją deklaratywnie w nowym
pliku `.browserslistrc` w root repo. Plik nie zmienia buildu (patrz Kontekst pkt 4).
Decyzja końcowa — w tym próg minSdk — należy do właściciela produktu; ten ADR
kończy się statusem do akceptacji.

Warianty progu minSdk (rekomendacja, nie zmiana — sama zmiana to osobne zadanie):

| Wariant | Znaczenie | Skutek |
| --- | --- | --- |
| A. Zostawić minSdk 24 | Bez zmian w `config.xml` | Najszerszy zasięg, ale urządzenia z API 24–28 poniżej flooru Quasara; potrzebny komunikat o nieobsługiwanym WebView |
| B. Podnieść minSdk do poziomu, na którym WebView 121 jest osiągalny (rekomendowany) | Jawny `preference` w `config.xml` | Gwarancja flooru w APK kosztem odcięcia najstarszych urządzeń |
| C. minSdk 24 + runtime check WebView | Bez zmian progu, komunikat w aplikacji | Kompromis: zasięg bez zmian, ale starsze urządzenia dostają degradację zamiast awarii |

Rekomendujemy wariant B albo C; wybór i próg liczbowy zatwierdza właściciel produktu.

**Wybór właściciela (2026-11-07, issue #307): wariant C.** minSdk 24 zostaje
bez zmian; `apps/web/src/bootstrap.ts` sprawdza wersję WebView z UA (`Chrome/NNN`)
i przy wersji poniżej 121 pokazuje nieblokujący komunikat z `data-testid`
zamiast cichej awarii. Bez nowych zależności. Wariant B (podniesienie minSdk)
odrzucony na ten moment - odcinałby najstarsze urządzenia bez potrzeby.

## Konsekwencje

### Pozytywne

- Jeden jawny floor dla QA, testów E2E i zgłoszeń błędów („nie wspieramy poniżej 121/123/17.2").
- `.browserslistrc` czytelny dla narzędzi audytowych bez wpływu na build.
- Ryzyko minSdk 24 jest nazwane i ma warianty decyzji, zamiast cichego rozjazdu.

### Negatywne / koszty

- Sama deklaracja niczego nie wymusza — stary WebView nadal uruchomi aplikację
  (ewentualnie z błędami), dopóki nie będzie runtime check (wariant C).
- Podniesienie minSdk (wariant B) odcina najstarsze urządzenia; wymaga decyzji
  biznesowej, nie technicznej.

### Neutralne

- Floor Quasara to ruchome okno (Baseline Widely Available, ok. 30 miesięcy);
  przy aktualizacji Quasara macierz trzeba odświeżyć nowym ADR-em.
- Ten ADR nie zmienia `vite.config`, `tsconfig`, `src-cordova/config.xml` ani minSdk.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Szersza macierz niż floor Quasara (np. Chrome 100+) | Pakiet `quasar` jest skompilowany dla flooru; wspieranie starszych przeglądarek wymagałoby ominięcia Quasara, nie deklaracji. |
| Węższa macierz (tylko najnowsze stabilne) | Odcina użytkowników bez podstawy w zależnościach; floor Quasara już jest konserwatywny. |
| Zapis macierz w `package.json` zamiast `.browserslistrc` | Rozprasza deklarację; osobny plik w root jest standardowym miejscem, które czytają audyty. |
| Zmiana minSdk w tym ADR-ze | ADR ma być dokumentacyjny bez zmian buildu (issue #307); zmiana progu to osobna decyzja właściciela produktu. |

## Powiązane

- Issues: #307
- [ADR-0015](0015-quasar-zamiast-vuetify.md) — Quasar 2 przez Vite plugin
- [ADR-0020](0020-vite-8-vue-devtools-mcp.md) — Vite 8
- [ADR-0032](0032-cordova-android.md) — aplikacja Android przez Cordova
- [ADR-0033](0033-android-audit.md) — audyt zgodności Android
- Pliki: `.browserslistrc`, `apps/web/vite.config.ts`, `apps/admin/vite.config.ts`
