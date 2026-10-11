# 02 — Specyfikacja designu Stitch (Cyfrowy Przewodnik Pielgrzyma)

**Zakres:** 12 plików `code.html` (mockupy Google Stitch) + 2 pliki DESIGN.md. Plików `screen.png` i `.zip` **nie czytano** (brak możliwości odczytu obrazu).
**Data odczytu:** 2026-10-11. **Wszystkie cytaty hex/klas są literalne** z plików źródłowych; wnioski oznaczone `[inferred]`.

**Uwaga o ścieżkach — repo zostało zrestrukturyzowane w trakcie reconu** (przez inne zadanie, nie przeze mnie):

| Ścieżka z briefu | Ścieżka aktualna (cytowana w raporcie) | Weryfikacja |
|---|---|---|
| `stitch_cyfrowy_przewodnik_pielgrzyma/` | `docs/reference/stitch-mockups/` | 12/12 plików `code.html` — identyczny SHA-256 jak przed przeniesieniem |
| `design.md` (root) | `docs/reference/design-ordynariat-portal.md` | identyczny bajtowo z `docs/reference/stitch-mockups/design.md` (SHA-256 `31036c8075e371cf…`) |
| `pielgrzym-vue/` | `legacy/pielgrzym-vue/` | `router.js` 1643 B, `style.css` 11162 B — bajtowo bez zmian |

Struktura `apps/web`, `apps/admin`, `apps/api`, `packages/*` istnieje jako **puste szkielety katalogów** (`features/.gitkeep`, `packages/ui/src/.gitkeep`) — kodu aplikacji docelowej jeszcze nie ma. Dlatego sekcja „Luki" porównuje mockupy z **obecną aplikacją Vue** = `legacy/pielgrzym-vue/`.

**Liczność źródeł:** 13 katalogów; 12 z `code.html`; 11 z `screen.png`; 1 (`ecclesiastical_order`) zawiera wyłącznie `DESIGN.md`. Katalog `pilgrim_plan_guide` **nie ma** `screen.png`.

---

## 1. Ekrany

Baza: `docs/reference/stitch-mockups/<folder>/code.html`. Kolumna „pliki" = numery linii kluczowych bloków.

| folder | ekran (PL) | cel | kluczowe bloki UI | główna akcja użytkownika |
|---|---|---|---|---|
| `plan_pielgrzyma` | **Plan Pielgrzyma** (Dzień 1: 15 Sierpnia, trasa „Warszawa - Otwock") | harmonogram dnia w układzie szyny czasu | TopAppBar (menu / ORDYNARIAT POLOWY / settings) :138-146; nagłówek dnia `h2` + trasa :149-152; 6 wierszy wydarzeń z szyną `w-20` + `border-r border-primary` :156-238; wiersz „Odpoczynek" wyszarzony (`bg-surface-container-highest opacity-80`) :198; CTA „Pobierz pełny plan (PDF)" :240-242; BottomNav 5 pozycji :245-266 | skan dnia i przejście do wydarzenia (w mockupie brak linków — wszystko statyczne) |
| `pilgrim_plan_guide` | **Plan Pielgrzyma** — **duplikat 1:1** | to samo | identyczne | identyczne |
| `menu_nawigacyjne_drawer` | **Menu Instytucjonalne** (drawer nad planem) | nawigacja boczna + podgląd kontekstu | TopAppBar :115-125; przygaszona treść planu `opacity-30 pointer-events-none` :129-143; overlay `absolute inset-0 bg-on-surface/40 z-20` :145; `<aside>` `w-80 … h-[calc(100vh-64px)] overflow-y-auto` :147; 6 pozycji + `<hr>` :153-179; BottomNav z podświetlonym „Plan" :183-204 | wybór pozycji menu / zamknięcie drawera |
| `modlitwa_ekran_g_wny` | **Modlitwa / Strefa Ducha** | hub kategorii modlitw | stały sidenav desktop z 11 pozycjami :122-142; mobilny TopAppBar „STREFA DUCHA" :146-154; hero 353/442 px z cytatem i gradientem :157-168; nagłówek „Kategorie Modlitw" z `border-b-2 border-primary` :171; 5 kafelków kategorii (48 px ikona + `chevron_right`) :172-223; BottomNav :228-249 | wejście w kategorię modlitw |
| `szczeg_y_modlitwy_modlitwa_o_poranku` | **Modlitwa o poranku** | tekst modlitwy do czytania | TopAppBar z `arrow_back` i `truncate` tytułem :110-120; hero 192/256 px + gradient `from-surface` :124-128; `<article>` `px-gutter pt-stack-lg max-w-3xl` :130; `h2` `headline-lg` + `border-b border-primary` :132-138; 4 akapity `leading-relaxed space-y-6` :140-153; akcje „Dodaj do ulubionych" (outline) i „Udostępnij" (tonal) :155-164; BottomNav :168-194 | dodanie do ulubionych / udostępnienie |
| `piewnik` | **Śpiewnik** | lista pieśni z wyszukiwaniem | fixed TopAppBar :115-123; `search-input` h-12 z ikoną `absolute left-3` :127-130; lista 5 pieśni: tytuł + tag kategorii + excerpt `line-clamp-1` + chip akordów :132-183; BottomNav (aktywny „Śpiewnik") :186-207 | filtrowanie i wejście w utwór |
| `widok_utworu_barka` | **Widok utworu — Barka** | treść pieśni z akordami i diagramami | TopAppBar z tytułem instytucji :115-123; karta metadanych (Autor sł. / Kategoria) + hashtagi :126-142; pasek diagramów akordów (siatka 3×4, kropki `rounded-full`) :144-184; 10 wersów w `grid-cols-12` (nr wersu / tekst / akordy) :186-237; refren wyróżniony `ml-4 border-l-2 border-primary italic` :202-221; FAB „Spis treści" :240-245; desktopowy pasek akcji (copy / play / transpose / `AA`) :246-259; BottomNav :261-282 | kopiowanie / transpozycja / zmiana rozmiaru tekstu |
| `mapa_i_atrakcje_pielgrzymki` | **Mapa Pielgrzymki** | trasa + atrakcje na mapie | TopAppBar :182-192; zakładki warstw „Trasa"/„Atrakcje" (`border-b-2 border-primary`) :196-203; kontener mapy z tłem-obrazem :205-207; kontrolki 40×40 px (+ / − / `my_location`) :209-219; trasa jako inline `<svg><path stroke="#ba1a1a" stroke-dasharray="2 1">` :221-223; markery: lokalizacja `animate-pulse`, postój (`bg-primary-container`), punkt wody :226-247; panel dolny „Atrakcje w okolicy" z kartami i `arrow_forward` :249-270; BottomNav (aktywna „Mapa") :272-299 | przełączanie warstw i podgląd atrakcji |
| `lista_dodanych_punkt_w` | **Lista Dodanych Punktów** | zapisane miejsca na trasie | TopAppBar :120-128; nagłówek „Lista Dodanych Punktów" + podtytuł :131-134; 3 karty punktów: tytuł + chip odległości (`bg-primary-fixed`) :139-141, opis, separator `border-t border-surface-container-highest pt-3` i para przycisków „Szczegóły" / „Nawiguj" :143-150; BottomNav (aktywna „Mapa") :187-209 | nawigacja do punktu / szczegóły |
| `szczeg_y_wydarzenia_msza_wi_ta` | **Szczegóły wydarzenia — Msza Św. Inauguracyjna** | szczegóły pojedynczego wydarzenia | TopAppBar z `arrow_back` i `<div class="w-10">` jako spacerem centrującym :169-175; hero `h-48` + pasek `schedule` „Dzisiaj, 08:00 - 09:30" :178-187; grid 2 kol. :189; „Opis i Wskazania" z calloutem `bg-surface-container-low border-l-4 border-primary-container` („Kolor liturgiczny: Biały") :192-201; „Lokalizacja" z placeholderem mapy i CTA „Nawiguj" :204-218; „Osoba Kontaktowa" z ikoną `call` :219-233; **brak BottomNav** — komentarz „Navigation shell suppressed…" :237 | nawigacja do miejsca / telefon do koordynatora |
| `szczeg_y_wydarzenia_wyj_cie_grup` | **Wyjście Grup Pielgrzymkowych** | szczegóły wymarszu + logistyka grup | TopAppBar :196-204; link „Wróć do Planu" z `onclick="window.history.back()"` :208-211; hero z godziną, tytułem `headline-lg-mobile` i lokalizacją :213-229; bento 2 kol. :231-284: mapa trasy :233-241 oraz „Logistyka Grup" z 3 grupami i swatchami `bg-[#FFD700]`, `bg-[#0000FF]`, `bg-[#4B5320]` + chip sektora :250-281; CTA „Pokaż trasę na mapie" / „Kontakt do koordynatora" :286-295; BottomNav (aktywny „Plan") :298-324 | przejście do mapy trasy / kontakt |
| `kontakt_i_wsparcie` | **Kontakt** | opiekunowie, duchowni, grupy komunikacyjne | stały drawer desktop 6 pozycji (aktywny „Kontakt" = `bg-primary-container`) :113-125; „Opiekunowie" — grid 1/2/3 kol. z kartami i przyciskiem „Zadzwoń" :140-170; „Duchowni" — grid 1/2 kol., przycisk `border-2 border-primary-container` :171-197; „Grupy Komunikacyjne" — 3 karty `bg-[#f0fdf4] border-l-4 border-primary-container` z przyciskiem `bg-[#25D366]` / `hover:bg-[#1DA851]` :198-232; BottomNav w wersji `grid grid-cols-5` (aktywny „Duch") :237-259 | zadzwonienie / dołączenie do grupy WhatsApp |

**Duplikat `pilgrim_plan_guide` vs `plan_pielgrzyma`:** oba `code.html` mają **15369 B, 267 linii, identyczny SHA-256 `6ffe2c198496caf3…`** → to ten sam plik; różni się wyłącznie obecnością `screen.png` (tylko w `plan_pielgrzyma`). Do implementacji liczy się **jeden** ekran Plan.

---

## 2. Design tokens

### 2.1 Brak custom properties
W żadnym z 12 plików nie występuje `var(--…)`, blok `:root` ani deklaracja `--nazwa:` (0 trafień). Jedyne style inline to `font-variation-settings: 'FILL' 0|1` (8 plików) i `background-image: url(...)` (6 obrazów). **Instrukcja z repo-root `design.md:42-46` (`--utd-color-primary` itd.) nie ma odpowiednika w mockupach** — tokeny istnieją wyłącznie jako inline `tailwind.config` (script `id="tailwind-config"`, linie 11-104 w większości plików).

### 2.2 Paleta (źródło: `ecclesiastical_order/DESIGN.md:3-53`; powtórzona 1:1 w `theme.extend.colors` każdego `code.html`)
Zestaw **50 kluczy jest identyczny we wszystkich 12 plikach**. „Użycie" = wystąpienia w klasach `bg-/text-/border-/from-/ring-/selection-/…` w markupie (nie w configu).

| grupa | wartości | użycie w markupie |
|---|---|---|
| primary | `primary #1f2e35`, `primary-container #35444c`, `on-primary #ffffff`, `on-primary-container #a1b1ba`, `primary-fixed #d5e5ef`, `primary-fixed-dim #b9c9d3`, `on-primary-fixed #0e1d25`, `on-primary-fixed-variant #3a4951`, `inverse-primary #b9c9d3`, `surface-tint #516169` | `primary` ~325×, `primary-container` ~84×, `on-primary` ~61×, `on-primary-container` ~52×, `primary-fixed` 3× (**tylko** `lista_dodanych_punkt_w`); pozostałe **nieużywane** |
| surface / neutral | `surface #f9f9f9`, `background #f9f9f9`, `surface-dim #dadada`, `surface-bright #f9f9f9`, `surface-container-lowest #ffffff`, `surface-container-low #f4f3f3`, `surface-container #eeeeee`, `surface-container-high #e8e8e8`, `surface-container-highest #e2e2e2`, `surface-variant #e2e2e2`, `surface-dark #2A363D`, `inverse-surface #2f3131`, `inverse-on-surface #f1f1f1` | najczęściej `surface`, `surface-container`, `surface-container-low`, `surface-dark` (warianty `dark:`); `surface-dim`, `surface-bright`, `inverse-surface`, `inverse-on-surface` **nieużywane** |
| tekst / obramowania | `on-surface #1a1c1c`, `on-background #1a1c1c`, `on-surface-variant #43474a`, `text-primary #000000`, `outline #73787b`, `outline-variant #c3c7ca` | wszystkie używane; `text-primary` tylko w 3 plikach (`szczeg_y_modlitwy`, `szczeg_y_wydarzenia_wyj_cie_grup`, `widok_utworu_barka`) |
| secondary (olive) | `secondary #61603a`, `secondary-container #e4e2b2`, `on-secondary #ffffff`, `on-secondary-container #65653e`, `secondary-fixed #e7e5b5`, `secondary-fixed-dim #cac99a`, `on-secondary-fixed #1d1d01`, `on-secondary-fixed-variant #494825`, `liturgical-olive #1A1A00` | **żaden nie występuje w markupie** — w tym `liturgical-olive #1A1A00` (zdefiniowany 12×, użyty 0×) |
| tertiary | `tertiary #3a281a`, `tertiary-container #523e2e`, `on-tertiary #ffffff`, `on-tertiary-container #c5a995`, `tertiary-fixed #fcddc6`, `tertiary-fixed-dim #dec1ac`, `on-tertiary-fixed #28180b`, `on-tertiary-fixed-variant #574332` | `tertiary` 7× (`group-hover:text-tertiary` w `plan_pielgrzyma`), `on-tertiary` 1× (`szczeg_y_wydarzenia_wyj_cie_grup:287`); pozostałe nieużywane |
| error | `error #ba1a1a`, `error-container #ffdad6`, `on-error #ffffff`, `on-error-container #93000a` | `error` 1× (marker lokalizacji, `mapa…:227`); pozostałe nieużywane |

**Kolory ad-hoc poza paletą** (twarde wartości w klasach/atrybutach):
- `kontakt_i_wsparcie:202,212,222` — `bg-[#f0fdf4]`; `:207,217,227` — `bg-[#25D366]`, `hover:bg-[#1DA851]` (branding WhatsApp);
- `szczeg_y_wydarzenia_wyj_cie_grup:252` `bg-[#FFD700]`, `:263` `bg-[#0000FF]`, `:274` `bg-[#4B5320]` (kolory grup);
- `mapa_i_atrakcje_pielgrzymki` — `text-[#35444C]` 6× (`:254,259,262,267,290`) oraz `stroke="#ba1a1a"` w SVG trasy `:222` (literalny uppercase hex, obok tokenu `primary-container`);
- cienie jako arbitrary values: `shadow-[0_1px_3px_0_rgba(0,0,0,0.1)]` (`lista…:137,153,169`), `shadow-[0_-1px_3px_rgba(0,0,0,0.05)]` (`modlitwa…:228`), `shadow-[0_0_0_2px_rgba(186,26,26,0.2)]` (`mapa…:227`);
- `bg-primary-container/10` (chip akordów, `piewnik:140,150,160,170,180`), `bg-on-surface/40` (overlay drawera), `border-white/30`, `from-black/80 via-black/40`.

### 2.3 Typografia
Jedna rodzina: **Poppins, wagi 400/500/600/700** (`https://fonts.googleapis.com/css2?family=Poppins:wght@400;500;600;700&display=swap`, 12/12 plików). Skala `theme.extend.fontSize` — identyczna we wszystkich plikach:

| token | wartość | źródło |
|---|---|---|
| `headline-lg` | 32px / 40px / w700 / letterSpacing -0.02em | config 12/12 |
| `headline-md` | 24px / 32px / w600 | config 12/12 |
| `headline-sm` | 20px / 28px / w600 | config 12/12 |
| `body-lg` | 16px / 24px / w400 | config 12/12 |
| `body-md` | 14px / 20px / w400 | config 12/12 |
| `label-lg` | 14px / 20px / w600 | config 12/12 |
| `label-sm` | 12px / 16px / w500 | config 12/12 |
| `label-sm-mobile` | 10px / 14px / w500 | **tylko** `szczeg_y_modlitwy_modlitwa_o_poranku` i `szczeg_y_wydarzenia_wyj_cie_grup` |
| `headline-sm-mobile` | 18px / 24px / w600 (w `szczeg_y_modlitwy`) i 20px / 28px / w600 (w `modlitwa_ekran_g_wny`, `szczeg_y_wydarzenia_wyj_cie_grup`) — **ta sama nazwa, dwie różne wartości** | 3 pliki |
| `headline-md-mobile` | 24px / 32px / w600 (deklaracja martwa) | `modlitwa_ekran_g_wny` |
| `headline-lg-mobile` | **użyty** (`szczeg_y_wydarzenia_wyj_cie_grup:219`) i **nigdzie niezdefiniowany** | luka |

Nadpisania w `<style>`: `body { font-family: 'Poppins', sans-serif; }` (m.in. `plan_pielgrzyma:106-115`, `piewnik:104-106`, `menu…:104-106`) oraz `.material-symbols-outlined { font-variation-settings: 'FILL' 0, 'wght' 400, 'GRAD' 0, 'opsz' 24; }` (`plan_pielgrzyma:117-119`, `mapa…:167-178` uwzględnia też `-webkit-tap-highlight-color: transparent`). Wariant `FILL 1` realizowany na 4 sposoby: klasa `.filled` (`plan_pielgrzyma:121-123`), `.fill` (`lista…:108-110`), `.icon-filled` (`szczeg_y_wydarzenia_wyj_cie_grup:184-186`), oraz inline `style="font-variation-settings: 'FILL' 1;"` — brak jednego standardu `[inferred: do ujednolicenia]`.

### 2.4 Promień (radius)
| plik | `theme.extend.borderRadius` | globalny override |
|---|---|---|
| `plan_pielgrzyma`, `pilgrim_plan_guide` | `DEFAULT 0.25rem, lg 0.5rem, xl 0.75rem, full 9999px, none 0px` (wartości domyślne Tailwind!) | **tak**: `* { border-radius: 0 !important; }` (`:126-128`) |
| `piewnik` | `DEFAULT 0.25rem, lg 0.5rem, xl 0.75rem, full 9999px` (brak klucza `none`) | nie |
| `widok_utworu_barka` | `DEFAULT/lg/xl/full = 0px` (klucze bez cudzysłowów) | nie |
| `kontakt_i_wsparcie`, `lista_dodanych_punkt_w`, `mapa_i_atrakcje_pielgrzymki`, `modlitwa_ekran_g_wny`, `szczeg_y_wydarzenia_msza_wi_ta`, `szczeg_y_wydarzenia_wyj_cie_grup` | `DEFAULT/lg/xl/full = 0px` | nie |
| `menu_nawigacyjne_drawer` | `DEFAULT/lg/xl/full = 0rem` | nie |
| `szczeg_y_modlitwy_modlitwa_o_poranku` | `DEFAULT/lg/xl/full = 0` (string bez jednostki) | nie |

Klasy `rounded-none` użyto 9× (`mapa`, `modlitwa` ×2, `piewnik` ×4, `szczeg_y_modlitwy` ×2); `rounded-full` **13×** — wyłącznie w `widok_utworu_barka` (kropki chwytów gitarowych, `:149,157,158,166,167,175,176`), czyli **jedyny świadomy wyjątek od 0px**. Wniosek: intencja „0 px" jest spójna, ale realizowana trzema mechanizmami (config, globalne `!important`, klasa `rounded-none`).

### 2.5 Spacing
`theme.extend.spacing` we wszystkich 12 plikach: `unit 4px`, `gutter 16px`, `margin 16px`, `stack-sm 8px`, `stack-md 16px`, `stack-lg 24px`. Dodatkowo **tylko** `szczeg_y_modlitwy_modlitwa_o_poranku` definiuje `safe: env(safe-area-inset-bottom, 20px)` (klucz użyty w markupie przez `pb-safe`).
Najczęściej używane klasy spacingowe: `p-stack-md` (12×), `pb-stack-md` (12×), `mt-unit` (12×), `px-margin` (9×), `gap-stack-sm` (7×), `mb-stack-lg`/«gap-stack-md»/«gap-margin» (6×), `gap-stack-lg` (4×), `p-stack-lg`/«mt-stack-lg»/«px-gutter»/«pt-stack-lg» (po 1-4×).

### 2.6 Breakpointy, cienie, wysokości
- Jedyny prefiks responsywny: **`md:`** (768 px) — `md:flex`, `md:hidden`, `md:grid-cols-2/3`, `md:pl-80`, `md:p-stack-lg`, `md:mt-0`, `md:pb-0`. Brak `sm:`/`lg:`/`xl:` — poza `kontakt_i_wsparcie:142` (`lg:grid-cols-3`).
- Stała wysokość pasków: `h-16` (64 px) dla TopAppBar i BottomNav (12/12), szerokość drawera `w-80` (320 px), hero: `h-48 md:h-64` (`szczeg_y_modlitwy`), `h-[353px] md:h-[442px]` (`modlitwa`), `h-48` (`msza`), ikona-kafelek `w-12 h-12`, kontrolki mapy `w-10 h-10`, pole szukania `h-12`.
- Cienie (mimo zakazu w DESIGN.md): `shadow-sm` 6× (`mapa` 5×, `modlitwa` 1×), 5× arbitrary `shadow-[…]`, `shadow-none` 5×. Dodatkowo klasy-pseudo Stitch: `docked`, `full-width`, `flat no shadows` (nie istnieją w Tailwind — patrz 3.1).

### 2.7 Konflikty z repo-root `design.md`
| element | `docs/reference/design-ordynariat-portal.md` | mockupy Stitch | ocena |
|---|---|---|---|
| primary | `#35444C` `(:11)` | `primary = #1f2e35`; `#35444c` to `primary-container` | **konflikt nazewnictwa** — ten sam hex, inna rola; wymaga decyzji (proponuję zachować nazwę „primary" dla #35444C w kodzie docelowym, bo tak jest w `legacy/…/style.css:4`) |
| secondary | `#1A1A00` `(:12)` | `secondary = #61603a`; `#1A1A00` = `liturgical-olive`, **0 użyć** | konflikt + token martwy |
| background | `#E6E6E6` `(:13)` | `background = #f9f9f9`; `#E6E6E6` **nie występuje w żadnym pliku** (0 trafień) | **sprzeczność** — szarość #E6E6E6 porzucona na rzecz #f9f9f9 |
| text primary | `#000000` `(:14)` | `text-primary = #000000`, ale tekst bazowy to `on-surface #1a1c1c` | częściowy konflikt (#000000 tylko w 3 ekranach) |
| radius | `0px` `(:24)` | 0px (3 mechanizmy), wyjątek `rounded-full` w diagramach chwytów | zgodne |
| font | Poppins `(:17)` | Poppins 400-700 | zgodne |
| zmienne CSS | `--utd-color-*` `(:42-46)` | brak jakichkolwiek custom properties | **sprzeczność** — mockupy nie używają nazw `utd-*` |
| tło pola formularza | `#F5F5F5` `(:160)` | `surface-container-lowest #ffffff` (`piewnik:129`) | rozbieżność |

---

## 3. Biblioteki i zależności

| zasób | dokładny URL / wersja | pliki |
|---|---|---|
| Tailwind CSS | `https://cdn.tailwindcss.com?plugins=forms,container-queries` — **Play CDN v3 (JIT w przeglądarce), bez numeru wersji** | 12/12 |
| Konfiguracja Tailwind | inline `<script id="tailwind-config">` z `tailwind.config = { darkMode: "class", theme: { extend: {…} } }` — 104-175 linii na plik | 12/12 |
| Poppins | `https://fonts.googleapis.com/css2?family=Poppins:wght@400;500;600;700&display=swap` | 12/12 (1× na plik) |
| Material Symbols Outlined | `https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:wght,FILL@100..700,0..1&display=swap` | 12/12 — **link wstawiony podwójnie** (2× na plik) |
| preconnect | `https://fonts.googleapis.com` + `https://fonts.gstatic.com` (z `crossorigin`) | tylko `mapa_i_atrakcje_pielgrzymki:161-162`, `modlitwa_ekran_g_wny:10-11` |
| Obrazy (placeholdery Stitch/AIDA) | `https://lh3.googleusercontent.com/aida-public/AB6AXu…` — 6 unikalnych URL-i | `mapa` (1), `modlitwa` (1), `szczeg_y_modlitwy` (1), `msza` (2), `wyjscie` (1) |
| SDK mapowe | **brak** — mapa to statyczny `background-image` + inline SVG `<path>` | — |
| Ikony | wyłącznie font Material Symbols (ligatury typu `via data-icon="event_note"`); brak SVG-iconów, brak Font Awesome | 12/12 |
| Biblioteki JS | **brak** — jedyny skrypt to Tailwind CDN; brak frameworka, brak routera, brak stanu | 12/12 |

### 3.1 Pułapki klas i utility (do naprawy przy implementacji)
- **`pb-safe`** użyte 9× (m.in. `plan_pielgrzyma:245`, `lista…:187`, `piewnik:186`, `widok_utworu_barka:261`), ale token `safe` istnieje tylko w configu `szczeg_y_modlitwy_modlitwa_o_poranku` → w pozostałych 8 plikach klasa **nie istnieje** i safe-area nie działa.
- **`text-label-sm-mobile` / `text-headline-sm-mobile`** używane w 7 plikach, zdefiniowane w 3 (patrz 2.3). `font-headline-lg-mobile` (`wyjscie:219`) — niezdefiniowane nigdzie.
- **Klasy-pseudo Stitch bez definicji**: `docked` (7×), `full-width` (7×), `flat no shadows` (7×, w tym jako trzy osobne tokeny `flat`, `no`, `shadows`), `hide-scroll` (`mapa:196` — styl scrollbara realizowany osobno przez `::-webkit-scrollbar`). Wszystkie są **no-opami**; nie należy ich przenosić 1:1.
- **`theme('colors.background')`** w zwykłym `<style>` (`wyjscie:178-179`) — przeglądarka nie przetworzy `theme()` (Play CDN przetwarza tylko bloki `type="text/tailwindcss"`, których w mockupach **nie ma**) → reguła `body { background-color: … }` jest odrzucana.
- **`darkMode: "class"`** + klasy `dark:*` w 11 plikach, ale żaden ekran nie ustawia klasy `dark` na `<html>` (jedyny wpis to `class="light"` w `kontakt_i_wsparcie:1`) → **ciemny motyw jest w mockupach niezaprojektowany wizualnie**, mimo rozbudowanych `dark:` (`bg-surface-dark #2A363D`, `text-on-primary-container`).
- Interaktywność: 0 `<form>`, 0 `<select>`, 0 `<textarea>`, 1 `<input>` (`piewnik:129`); nawigacja oparta na `href="#"`; jedyny realny `onclick` to `window.history.back()` (`wyjscie:208`).

---

## 4. Wzorce komponentów

Klasy podane literalnie (kolejność jak w źródle), do mapowania na bibliotekę komponentów.

| # | wzorzec | ekrany | klasy / znaczniki |
|---|---|---|---|
| 1 | **TopAppBar (root)** | wszystkie 12 | `bg-surface dark:bg-surface-dark border-b border-outline-variant flex justify-between items-center w-full px-4 h-16 sticky top-0 z-40`; tytuł: `font-headline-sm text-headline-sm uppercase tracking-widest text-primary`; ikony: `p-2 hover:bg-surface-container-high` |
| 1a | TopAppBar fixed (bez sticky) | `piewnik:115`, `widok_utworu_barka:115` | `… fixed top-0 z-50` |
| 1b | TopAppBar z powrotem | `szczeg_y_modlitwy:110-120`, `msza:169-175` | `arrow_back` + `p-2 -ml-2`; centrowanie przez `flex-1 text-center truncate` lub `<div class="w-10">` spacer |
| 2 | **BottomNav 5 tabów** | 10 ekranów (brak w `msza`) | `fixed bottom-0 left-0 w-full z-50 flex justify-around items-center px-4 pb-safe h-16 bg-surface border-t border-outline-variant`; item: `flex flex-col items-center justify-center pt-1 scale-95 active:scale-90 transition-transform duration-150 w-full h-full`; aktywny: `text-primary border-t-2 border-primary` + FILL 1; etykieta `font-label-sm text-label-sm-mobile` |
| 3 | **Drawer + przygaszenie** | `menu_nawigacyjne_drawer:145-180`, `kontakt_i_wsparcie:113-125`, `modlitwa:122-142` | overlay `absolute inset-0 bg-on-surface/40 z-20`; aside `w-80 border-r border-outline-variant flex flex-col h-full py-8`; link `flex items-center gap-margin px-margin py-3 text-on-surface-variant hover:bg-surface-container transition-all duration-300`; aktywny `bg-primary-container text-on-primary-container font-bold` |
| 4 | **Stały sidenav (desktop)** | `kontakt:113`, `modlitwa:122` | `hidden md:flex flex-col h-screen py-8 bg-surface border-r border-outline-variant w-80 shrink-0 sticky top-0 left-0 z-40` |
| 5 | **Nagłówek sekcji z linią** | `kontakt:141,172,199`, `modlitwa:171`, `szczeg_y_modlitwy:132`, `msza:192,205,219` | `font-headline-md text-headline-md text-primary mb-stack-sm border-b border-primary-container pb-2` (warianty: `border-b border-primary`, `border-b-2 border-primary`) |
| 6 | **Karta treści** | 11 ekranów | `bg-surface border border-outline-variant p-stack-md`; wariant jasny `bg-surface-container-lowest`; wariant akcentowany `border border-primary-container bg-surface-container-lowest`; brak cienia |
| 7 | **Lista z separatorami** | `piewnik:132`, `modlitwa:172`, `lista…:135`, `menu…:131-142` | kontener `flex flex-col border border-outline-variant bg-surface-container-lowest`; wiersz `flex flex-col p-4 border-b border-outline-variant hover:bg-surface-container-low transition-colors`; ostatni wiersz bez `border-b` |
| 8 | **Wiersz harmonogramu (szyna czasu)** | `plan_pielgrzyma:156-238` | `flex items-stretch border-b border-outline-variant pb-stack-md pt-stack-sm hover:bg-surface-container-low group`; szyna `w-20 shrink-0 border-r border-primary flex flex-col items-start pr-stack-sm` z `headline-sm` (godzina) + `label-sm uppercase tracking-wider` (typ); treść `pl-stack-md flex-grow` + `body-lg font-bold` + `body-md` z ikoną `text-[16px]` |
| 9 | **Chip / tag** | 9 ekranów | tag konturowy: `font-label-sm text-label-sm text-outline border border-outline-variant px-2 py-1 uppercase tracking-wider`; chip wartości: `font-label-sm text-primary-container bg-primary-container/10 px-2 py-0.5`; hashtag: `bg-primary-container text-on-primary px-3 py-1 border border-primary-container`; chip odległości `bg-primary-fixed` (`lista…:140`) |
| 10 | **Przyciski** | 11 ekranów | primary: `bg-primary-container text-on-primary font-label-lg text-label-lg py-3 uppercase tracking-wider hover:bg-primary transition-colors`; wariant z ramką: `bg-transparent border-2 border-primary-container text-primary-container`; tonalny: `bg-surface-container text-primary`; pełna szerokość `w-full … flex items-center justify-center`; wszystkie z `rounded-none` lub globalnym 0px |
| 11 | **Kafelek ikony + chevron** | `modlitwa:172-223`, `kontakt:147-148,161`, `msza:223-224` | `w-12 h-12 flex items-center justify-center bg-surface-container-high border border-outline-variant group-hover:border-primary transition-colors`; strzałka `text-outline group-hover:text-primary transform group-hover:translate-x-1` |
| 12 | **Search bar** | `piewnik:127-130` | `w-full h-12 pl-10 pr-4 bg-surface-container-lowest border border-outline-variant rounded-none font-body-lg focus:outline-none focus:border-primary` + ikona `absolute left-3 top-1/2 -translate-y-1/2 text-outline` |
| 13 | **Tabs podkreślane** | `mapa:196-203` | `flex-1 py-3 px-4 text-center font-label-lg text-primary border-b-2 border-primary bg-surface` vs `border-b-2 border-transparent text-on-surface-variant hover:bg-surface-container-high` |
| 14 | **Hero / baner z gradientem** | `modlitwa:157-168`, `szczeg_y_modlitwy:124-128` | `relative w-full h-[353px] md:h-[442px] flex items-center justify-center overflow-hidden border-b border-outline-variant`; tło `absolute inset-0 bg-cover bg-center` + `data-alt`; nakładka `absolute inset-0 bg-gradient-to-t from-black/80 via-black/40 to-transparent z-10` |
| 15 | **Callout z lewym paskiem** | `msza:197-200`, `kontakt:202,212,222` | `bg-surface-container-low border-l-4 border-primary-container p-3 mt-2` (z etykietą `font-label-lg block mb-1`) |
| 16 | **Swatch grupy / koloru** | `wyjscie:252,263,274` | `w-4 h-4 bg-[#FFD700] border border-outline-variant` + etykieta `font-label-lg` i chip sektora `flex items-center gap-2 bg-surface-container-high px-3 py-1` |
| 17 | **Grid kart (bento)** | `kontakt:142,173,200`, `msza:189`, `wyjscie:231` | `grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-gutter` / `grid grid-cols-1 md:grid-cols-2 gap-stack-md` |
| 18 | **Panel dolny mapy** | `mapa:249-270` | `bg-surface border-t border-outline-variant p-4 shrink-0 flex flex-col gap-4`; wiersz `bg-surface-container p-3 border border-outline-variant flex items-start gap-3` + `arrow_forward` |
| 19 | **FAB / pasek akcji kontekstowych** | `widok_utworu_barka:240-259` | FAB `fixed bottom-20 right-4 flex flex-col gap-2 z-40` + `bg-primary-container text-on-primary p-4 border border-primary`; pasek desktop `fixed bottom-20 left-1/2 -translate-x-1/2 … hidden md:flex` |
| 20 | **Tooltip / popover markera** | `mapa:230-247` | `hidden group-hover:block absolute top-full whitespace-nowrap z-20 bg-surface border border-outline-variant px-2 py-1` |
| 21 | **Kontrolki mapy** | `mapa:209-219` | kolumna `absolute top-4 right-4 flex flex-col gap-2`; przycisk `w-10 h-10 bg-surface border border-outline-variant flex items-center justify-center shadow-sm hover:bg-surface-container-high` |
| 22 | **Ekran pusty (empty state)** | **BRAK w mockupach (0/12)** | — |
| 23 | **Bottom sheet** | **BRAK w mockupach** (panel dolny mapy jest statyczny, nie przesuwalny) | — |
| 24 | **FAB „add point"** | **BRAK** — zapis punktu odbywa się z tooltipa markera (`mapa:234`) | — |

---

## 5. Struktura nawigacji

**Model widoczny w mockupach (spójny w 10 z 12 plików):**
1. **TopAppBar** (`h-16`): hamburger (`menu`) → drawer; tytuł instytucji `ORDYNARIAT POLOWY` (uppercase, tracking-widest); ikona `settings`. Na podstronach transakcyjnych hamburger zastępowany przez `arrow_back` (2 ekrany) lub linkiem tekstowym „Wróć do Planu" (1 ekran).
2. **BottomNav** — 5 pozycji, zawsze w tej kolejności, z ikoną + etykietą: **Plan** (`event_note`), **Modlitwa** (`menu_book`), **Śpiewnik** (`music_note`), **Mapa** (`map`), **Duch** (`church`). Stan aktywny: `border-t-2 border-primary` + `FILL 1` + `text-primary`. W 7 plikach navbar ma `md:hidden`, w 3 (`kontakt`, `mapa`, `menu_nawigacyjne_drawer`) nie ma — niespójność nośnika desktopowego.
3. **Drawer „Menu Instytucjonalne"** — 6 pozycji + separator: Profil Pielgrzyma (`person`), Aktualności (`campaign`), Dokumenty (`description`), Kontakt (`contact_support`), `<hr>`, Ustawienia (`settings`), Wyloguj (`logout`). W `modlitwa_ekran_g_wny:127-140` ten sam drawer zawiera **11 pozycji** (5 tabów + separator + 6 instytucjonalnych) → docelowo prawdopodobnie jeden sidenav łączący oba zbiory [inferred].

**Proponowana mapa tras** (na podstawie `legacy/pielgrzym-vue/src/router.js:12-29` + mockupów; brak URL-i w mockupach → mapowanie [inferred]):

| ekran mockupu | istniejąca trasa w `legacy` | uwagi |
|---|---|---|
| plan_pielgrzyma / pilgrim_plan_guide | `/plan` → `PlanView.vue` | zgodne |
| szczeg_y_wydarzenia_* | `/plan/:id` → `EventView.vue` | jedna trasa obsługuje oba warianty (msza / wyjście grup) |
| menu_nawigacyjne_drawer | brak trasy (stan UI w `App.vue`) | drawer = komponent, nie route |
| modlitwa_ekran_g_wny | `/modlitwa` i `/duch` → `PrayerView.vue` | dwa adresy, jeden widok (świadome w `router.js:18-19`) |
| szczeg_y_modlitwy_… | `/modlitwa/:id` → `PrayerDetailView.vue` | zgodne |
| piewnik | `/spiewnik` → `SongbookView.vue` | zgodne |
| widok_utworu_barka | `/spiewnik/:id` → `SongView.vue` | zgodne |
| mapa_i_atrakcje_pielgrzymki | `/mapa` → `MapView.vue` | zakładki mockupu (Trasa/Atrakcje) ≠ 3-chipowy przełącznik w aplikacji (Trasa/Zapisane/lokalizacja) |
| lista_dodanych_punkt_w | `/mapa/punkty` → `SavedPointsView.vue` | zgodne |
| kontakt_i_wsparcie | `/kontakt` → `ContactView.vue` | zgodne |
| (drawer) Profil/Aktualności/Dokumenty/Ustawienia | `/profil`, `/aktualnosci`, `/dokumenty`, `/ustawienia` → `InfoView.vue` | 4 trasy na 1 widok — placeholdery |
| — (brak w mockupach) | brak | login/OTP, admin, wybór pielgrzymki, lista uczestników → **nowe trasy** |

---

## 6. Luki

### 6.1 Mockup pokazuje, aplikacja (legacy) NIE implementuje
| element z mockupu | stan w `legacy/pielgrzym-vue` | plik odniesienia |
|---|---|---|
| Szyna czasu + typ wydarzenia (Pobudka/Liturgia/Wymarsz) + wyszarzenie postoju | brak — `PlanView` renderuje płaską listę `router-link` bez kolumny czasu i bez typu | `src/views/PlanView.vue:8-13` vs `plan_pielgrzyma:156-238` |
| Nagłówek dnia z trasą w jednej linii (`border-b border-primary`) | `eyebrow` z trasą nad `h2` — bez linii | `PlanView.vue:6-7` |
| Hero-obrazy na 5 ekranach (modlitwa, szczegóły modlitwy, msza, wyjscie, mapa) | brak warstwy wizualnej hero | `PrayerView.vue`, `PrayerDetailView.vue` |
| Cytat na tle hero z gradientem | cytat w zwykłej karcie | `PrayerView.vue:4-7` |
| Kafelki ikon kategorii 48 px + chevron | zwykłe wiersze listy z `tag` | `PrayerView.vue:9-14` |
| Pola „Kolor liturgiczny", adres z placeholderem mapy, hero wydarzenia | brak pól; `event.address` renderowane jako tekst | `EventView.vue:6-10` vs `msza:192-218` |
| Kolory grup (swatche `#FFD700`/`#0000FF`/`#4B5320`) i chip sektora | renderowane jako płaskie chipy tekstowe „nazwa · sektor", bez koloru | `EventView.vue:18-21`; dane `src/data/plan.json` (grupy bez pola koloru) |
| CTA „Pokaż trasę na mapie" / „Kontakt do koordynatora" na ekranie wydarzenia | tylko „Nawiguj" (link OSM) + „Wróć do planu" | `EventView.vue:29-32` |
| Zakładka „Atrakcje" jako osobna warstwa mapy (obok „Trasa") | przełącznik chipów „Trasa"/„Zapisane (n)" — brak warstwy „Atrakcje" z osobną treścią | `MapView.vue:3-7` vs `mapa:196-203` |
| Kontrolki +/− jako 40×40 px w prawym górnym narożniku + marker własnej lokalizacji `animate-pulse` | `L.control.zoom({position:'topright'})` (domyślny wygląd Leaflet) + `circleMarker` po kliknięciu ikony | `MapView.vue:75,93-100` vs `mapa:209-228` |
| Tooltip markera po hover (nazwa + godzina/opis) | popup Leaflet po kliknięciu | `MapView.vue:52-66` vs `mapa:230-247` |
| Typy markerów: postój / punkt wody / lokalizacja (różne rozmiary i tła) | jeden domyślny marker Leaflet + circleMarker | `MapView.vue:52-66` |
| Karta punktu z chipem `bg-primary-fixed` i parą „Szczegóły"/„Nawiguj" | karta z `tag` + linki „Nawiguj"/„Usuń" (bez „Szczegóły", bez odległości w tle) | `SavedPointsView.vue:4-13` vs `lista…:137-150` |
| Sekcja „Grupy komunikacyjne" z brandingiem WhatsApp (`#25D366`, `#f0fdf4`, `border-l-4`) i linkiem do grupy | 3 karty bez kolorów; akcja = skopiowanie nazwy grupy do schowka | `ContactView.vue:21-25,29-41` vs `kontakt:198-232` |
| Grid 3-kolumnowy opiekunów i 2-kolumnowy duchownych na desktopie | jedna kolumna kart | `ContactView.vue:4-20` |
| Numeracja wersów, wyróżnienie refrenu (`border-l-2 italic`), transpozycja, odtwarzanie, FAB „Spis treści" | brak numeracji/refrenu; przyciski: Spis treści, Kopiuj, `A+` (bez transpozycji i play) | `SongView.vue:10-17` vs `barka:186-259` |
| Metadane utworu: „Autor sł." (jest), „Kategoria" (jest), hashtagi (są) — plus układ 2-kolumnowy etykieta/wartość z `w-24` | `meta-row` w jednej linii — funkcjonalnie pokryte | `SongView.vue:6-8` |
| Dark mode (`dark:*` w 11 plikach, `bg-surface-dark #2A363D`) | aplikacja ma własny motyw `[data-theme="dark"]` z **innymi** wartościami (`--primary #e6ecef`, `--surface #1a1c1c`) | `style.css:215-227` vs config mockupów |
| Breakpoint `md:` (768 px) | aplikacja przełącza układ dopiero na `1024px` | `style.css:162` vs mockupy |
| Pobranie planu jako PDF (`Pobierz pełny plan (PDF)`) | zaimplementowane jako `window.print()` | `PlanView.vue:16,26` — pokryte funkcjonalnie |

### 6.2 Aplikacja potrzebuje, żadnego mockupu nie ma
| potrzeba | dowód braku w mockupach | konsekwencja |
|---|---|---|
| **Logowanie e-mail + OTP** (bez haseł) | 0 formularzy, 0 pól e-mail, 0 ekranów logowania w 12 plikach; drawer ma tylko „Wyloguj" (`kontakt:123`, `menu:175-178`) i „Profil Pielgrzyma" | trzeba zaprojektować: ekran e-mail → ekran kodu OTP → błąd/wygaszenie kodu → limit prób; brak wzorca wizualnego (input tylko w `piewnik:129`) |
| **Interfejs admina (Airtable-like)** | brak jakiegokolwiek ekranu tabeli/CRUD/edycji; mockupy są 100% read-only | brak wzorców: tabela z sortowaniem, inline edit, filtry, pasek narzędzi, dialog potwierdzenia |
| **Wybór pielgrzymki (multi-pilgrimage)** | mockupy są zaszyte na jedną pielgrzymkę („Dzień 1: 15 Sierpnia", „Warszawa - Otwock"); brak selektora/kontekstu; `plan.json` ma **1 dzień i 6 wydarzeń** | brak nagłówka z kontekstem pielgrzymki w TopAppBar/BottomNav |
| **Lista uczestników / zapisy / kwatery** | brak; „Profil Pielgrzyma" istnieje tylko jako pozycja drawera i placeholder w `InfoView`; „Karta uczestnika" to nazwa dokumentu | brak modelu danych (obecnie `plan.json`, `places.json`, `prayers.json`, `songs.json` — brak encji użytkownika) |
| **Ekran Ustawień** (`/ustawienia`) | tylko ikona `settings` w TopAppBar; żaden mockup nie pokazuje treści ustawień | motyw i duży tekst są zaimplementowane w aplikacji, ale bez wzorca wizualnego |
| **Aktualności i Dokumenty** jako realne ekrany | tylko pozycje drawera; brak listy/treści | `InfoView.vue:44-53` używa danych zaszytych w komponencie |
| **Empty states, loading, błędy, offline** | 0/12 ekranów pustych; brak skeletona/spinnera; brak banera offline (PWA `sw.js` istnieje po stronie aplikacji) | wszystkie stany brzegowe do zaprojektowania od zera |
| **Nawigacja powrotu na ekranach 1-go poziomu** | mockupy nie mają breadcrumbów ani historii — tylko `arrow_back` i link tekstowy | brak wzorca dla głębszych hierarchii (np. pielgrzymka → grupa → uczestnik) |
| **Mapa z realnym SDK / kafelkami** | mockup mapy to statyczny obraz + SVG; brak atrybucji, brak stylu kafelków | decyzja o dostawcy (aplikacja używa dziś OSM/Leaflet, `MapView.vue:76-79`) — brak wytycznych wizualnych |

---

## 7. Rekomendacja mapowania na Vuetify 3 / Quasar 2

| wzorzec Stitch (klasy) | Vuetify 3 | Quasar 2 | uwagi migracyjne |
|---|---|---|---|
| TopAppBar `h-16 sticky border-b bg-surface` | `v-app-bar` (`flat`, `density="default"`, `height="64"`, `color="surface"`) | `q-header > q-toolbar` (bez `q-toolbar--rounded`) | wyłączyć cień: Vuetify `flat` / Quasar `no-shadow` |
| BottomNav 5 tabów `fixed bottom-0 h-16 border-t` | `v-bottom-navigation` (`mode="shift"`, `grow`, `height="64"`, `flat`) | `q-footer > q-tabs` (`dense`, `no-caps`) | ikony: Vuetify `v-icon` z Material Symbols (zmienna `FILL`); aktywne podkreślenie `border-t-2` → własna klasa |
| Drawer `w-80 border-r` + overlay `bg-on-surface/40` | `v-navigation-drawer` (`width="320"`, `temporary`/`permanent`, `scrim`) | `q-drawer` (`side="left"`, `width="320"`, `overlay`, `bordered`) | scrim domyślnie ciemniejszy — nadpisać na `rgba(26,28,28,.4)` |
| Lista z separatorami `border-b border-outline-variant` | `v-list` + `v-list-item` (`lines="two"`, `v-divider`) | `q-list` + `q-item` (`bordered`, `separator`) | wyłączyć zaokrąglenia: `rounded="0"` |
| Karta `border p-stack-md` (bez cienia) | `v-card` (`variant="outlined"`, `flat`, `rounded="0"`) | `q-card` (`flat bordered`) | 0 px we wszystkich komponentach: globalny `$border-radius-root: 0` (Vuetify) / `$generic-border-radius: 0` (Quasar) |
| Przycisk primary `bg-primary-container uppercase tracking-wider` | `v-btn` (`color="primary"`, `variant="flat"`, `rounded="0"`, `block`) | `q-btn` (`color="primary"`, `unelevated`, `no-caps` = false, `class="full-width"`) | w mockupach `uppercase` — w Vuetify/Quasar wyłączyć domyślny `text-transform` lub zostawić uppercase w motywie |
| Przycisk konturowy `border-2 border-primary-container` | `v-btn variant="outlined"` | `q-btn outline` | grubość 2 px → custom `border-width` |
| Tabs podkreślane `border-b-2 border-primary` | `v-tabs` + `v-tab` (`slider-color="primary"`) | `q-tabs` (`indicator-color="primary"`, `align="justify"`) | `align="justify"` = `flex-1` |
| Chip/tag `label-sm border px-2 py-1 uppercase` | `v-chip` (`variant="outlined"`, `size="small"`, `rounded="0"`) | `q-chip` (`outline`, `dense`, `square`) | chip wartości: `bg-primary-container/10` → własna klasa lub `color="primary" variant="tonal"` |
| Search bar `h-12 pl-10 border focus:border-primary` | `v-text-field` (`variant="outlined"`, `density="comfortable"`, `hide-details`, `prepend-inner-icon="search"`) | `q-input` (`outlined`, `dense`, `clearable`) | podkreślić, że mockup ma obramowanie 1 px i 0 px radius |
| Lista kategorii z kafelkiem 48 px + chevron | `v-list-item` + `v-avatar rounded="0"` + `append-icon="chevron_right"` | `q-item` + `q-item-section avatar` + `q-item-section side` | hover-owe przesunięcie chevronu = CSS `transform` |
| Wiersz harmonogramu z szyną czasu `w-20 border-r` | `v-row`/`v-col` (2 kolumny) lub własny komponent z `v-divider vertical` | `q-item` z `q-item-section side` + `q-separator vertical` | brak gotowego „timeline" — Vuetify `v-timeline` jest wizualnie odmienny; rekomendacja: własny komponent na bazie `v-list` [inferred] |
| Hero z obrazem i gradientem | `v-img` + `v-responsive` + nakładka `v-overlay`/`gradient` | `q-img` + `q-linear-gradient` lub slot `loading`/`error` | użyć `q-img`/`v-img` dla lazy-loadingu |
| Panel dolny mapy / FAB | `v-bottom-sheet` / `v-fab` (Vuetify 3.5+) / `v-speed-dial` | `q-dialog position="bottom"` / `q-page-sticky` + `q-btn round` | mockup ma FAB **kwadratowy** (`rounded 0`) |
| Kontrolki mapy +/− / lokalizacja | `v-btn-group` lub `v-btn` w `v-sheet`; mapa: `vue-leaflet`/`@vue-leaflet/vue-leaflet` (Vuetify nie ma mapy) | `q-btn` w `q-card`; mapa: Leaflet lub `quasar-ui-qmap` (Google Maps) | decyzja o dostawcy mapy poza zakresem obu bibliotek |
| Tooltip markera | `v-tooltip` / popup Leaflet | `q-tooltip` / popup Leaflet | w mockupie tooltip tylko na hover — na mobile wymaga tapnięcia |
| Swatch koloru grupy `w-4 h-4 bg-[#FFD700]` | `v-avatar size="16" rounded="0"` lub własny `span` | `q-badge`/`div` z klasą | kolor trzeba dodać do modelu danych (dziś brak w `plan.json`) |
| Callout `border-l-4 border-primary-container` | `v-alert` (`variant="tonal"`, `border="start"`, `dense`) | `q-banner` (`dense`) lub `q-card` z klasą | `v-alert border="start"` daje dokładnie lewy pasek 4 px [inferred] |
| Empty state | `v-empty-state` (Vuetify 3.6+) | `q-icon` + `q-item-label` we własnym komponencie | brak w mockupach — do zaprojektowania |
| Dark mode `darkMode: "class"` | `v-theme-provider theme="dark"` + `useTheme()` | `Dark plugin` (`$q.dark.set(true)`) | obecny `[data-theme]` w `style.css:215` do zastąpienia przez motyw biblioteki |
| Typografia (7 tokenów Poppins) | `$typography` w `vuetify/settings` (mapowanie `headline-lg`→`h4`, `body-md`→`body-2`…) | `$typography` w `quasar.variables.scss` | mapowanie 1:1 nazw tokenów Stitch na skalę biblioteki [inferred] |
| Spacing `unit/gutter/margin/stack-*` | `$spacer`, utilities `pa-4`/`ga-4` (4 px = 1 krok) | `$space-base`, klasy `q-pa-md` (16 px) | tokeny Stitch są zgodne z siatką 4/8 px obu bibliotek |

**Rekomendacja końcowa [inferred]:** Vuetify 3 ma bliższe odpowiedniki dla `v-bottom-navigation`, `v-alert border="start"`, `v-empty-state` i `v-fab`; Quasar 2 wygrywa w `q-drawer`/`q-img` i lżejszym CLI, ale wymaga więcej CSS przy 0 px radius i przy pasku dolnym. Oba wymagają globalnego wyłączenia zaokrągleń (`$border-radius-root: 0` / `$generic-border-radius: 0`) oraz własnego komponentu szyny czasu.
