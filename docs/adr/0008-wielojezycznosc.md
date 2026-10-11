# ADR-0008: Wielojęzyczność — tylko polski w v1, i18n przygotowane

- **Status:** Zatwierdzony
- **Data:** 2026-10-11
- **Decydenci:** Zespół projektu (decyzja właściciela produktu: pasjonatprogramowania)
- **Dotyczy:** `apps/web`, `apps/admin`, `packages/shared`

## Kontekst

Aplikacja obsługuje polskich pielgrzymów i jest prowadzona przez Ordynariat Polowy
Wojska Polskiego. Portal instytucjonalny, z którego czerpiemy identyfikację wizualną,
ma wersję angielską (`EN`), więc pytanie o wielojęzyczność jest zasadne.

Stan faktyczny: cała treść jest po polsku. W prototypie teksty są **wpisane na sztywno
w szablony** (np. `<h1>Plan pielgrzyma</h1>`, `placeholder="Szukaj pieśni..."`).
Nie ma żadnej warstwy tłumaczeń.

Ryzyko: gdy pojawi się potrzeba wersji angielskiej (np. pielgrzymka międzynarodowa,
sojusznicy, dokumentacja dla partnerów), koszt ekstrakcji tekstów z 20+ komponentów
będzie znacznie wyższy niż koszt zrobienia tego od razu. Jednocześnie wprowadzenie
pełnego i18n z tłumaczeniami, których nikt nie używa, to praca bez wartości
i dodatkowa złożoność dla juniora.

## Decyzja

**Interfejs użytkownika jest w języku polskim, bez wyboru języka w v1. Warstwa
tłumaczeń istnieje technicznie od pierwszego commita, ale z jednym zestawem plików
(`pl`) — tak, aby dodanie `en` nie wymagało refaktoryzacji.**

Konkretnie:

1. **Biblioteka:** `vue-i18n` (v10+, Composition API, `legacy: false`).
2. **Lokalizacja plików:** `apps/web/src/locales/pl.json` i `apps/admin/src/locales/pl.json   oraz wspólne `packages/shared/src/locales/pl.json` (walidacje, komunikaty błędów API).
3. **Zasada wiążąca: żaden tekst widoczny dla użytkownika nie jest wpisany na sztywno
   w komponencie.** Każdy string przechodzi przez `t('klucz')`. Dotyczy to także
   `placeholder`, `aria-label`, `title`, tekstów `alt`, komunikatów walidacji
   i tekstów przycisków.
4. **Struktura kluczy** — hierarchiczna, według obszaru funkcjonalnego, nie według ekranu:
   ```json
   {
     "common": { "save": "Zapisz", "cancel": "Anuluj", "loading": "Wczytywanie..." },
     "auth":   { "emailLabel": "Adres e-mail", "codeSent": "Wysłaliśmy kod na {email}" },
     "plan":   { "title": "Plan pielgrzyma", "empty": "Plan nie został jeszcze opublikowany" },
     "songbook": { "search": "Szukaj pieśni", "noResults": "Nie znaleziono pieśni" },
     "validation": { "email": "Podaj poprawny adres e-mail" }
   }
   ```
5. **Brak liczby mnogiej w v1?** Nie — używamy wbudowanego mechanizmu plurals
   `vue-i18n` dla polskich form (1 pieśń / 2 pieśni / 5 pieśni), bo to najczęstsze
   miejsce błędu przy późniejszym dodawaniu języka i poprawianie go w 20 miejscach
   jest drogie.
6. **Formatowanie dat, liczb i walut** przez `Intl` z lokalizacją z i18n
   (a nie ręczne `toLocaleDateString('pl-PL')` rozsiane po kodzie). Daty prezentujemy
   w strefie czasowej urządzenia, przechowujemy w UTC.
7. **Wartości słownikowe w bazie są po angielsku** (`events.type`: `departure`, `mass`,
   `meal`…), a ich etykiety polskie żyją w `locales/pl.json`. Baza nie przechowuje tekstu
   widocznego dla użytkownika, bo zmiana treści interfejsu nie może wymagać migracji danych.
   Wyjątek: treści autorskie (pieśni, modlitwy, opisy wydarzeń) są w języku, w jakim
   wprowadził je organizator — patrz punkt 8.

8. **Treść z bazy danych nie jest tłumaczona w v1.** Pieśni, modlitwy, opisy wydarzeń
   są w języku, w jakim wprowadził je organizator. Model danych **przewiduje** pole
   `locale` na rekordach treści (domyślnie `pl`), ale UI go nie filtruje.
   Dzięki temu dodanie wersji angielskiej treści nie wymaga migracji schema.
8. **Wykrywanie języka:** na starcie aplikacja ustawia `locale` na `pl` na sztywno
   (nie używamy `navigator.language`), ale zapisuje wybór w `localStorage`, więc
   przełącznik języka można dodać jednym komponentem.
9. **Kod źródłowy, komentarze i dokumentacja są po polsku** — zespół jest polski,
   a komentarze wyjaśniają decyzje biznesowe (np. „kod nie może wygasnąć przed wysyłką"),
   które po angielsku straciłyby niuanse. Nazwy zmiennych, funkcji i typów są po angielsku
   (standard branżowy, ułatwia korzystanie z bibliotek).

## Konsekwencje

### Pozytywne

- Dodanie języka angielskiego to nowy plik `en.json` + przełącznik — dni, nie tygodnie.
- Wszystkie teksty w jednym miejscu → łatwiejsza korekta językowa (jedna osoba może
  przejrzeć całość bez czytania kodu).
- Poprawne polskie formy mnogie od początku.
- Spójne formatowanie dat i liczb.
- Test może wykrywać brakujące klucze tłumaczeń (zadanie `T-0x`).

### Negatywne / koszty

- Każdy nowy tekst to dwa kroki (klucz + wartość) zamiast jednego. Realny narzut
  na juniora, ale ograniczony.
- Ryzyko „i18n dla i18n" — klucze bez wartości biznesowej. Mitygacja: trzymamy
  strukturę prostą, nie budujemy systemu wtyczek ani tłumaczeń maszynowych.
- `vue-i18n` to ~20 kB w bundlu. Akceptowalne.

### Neutralne

- Nie używamy `<i18n>` bloków w SFC (trudniejsze w narzędziach) — tylko JSON.
- Tłumaczenia nie są wczytywane leniwie w v1 (jeden mały plik); gdyby plik urósł,
  dodamy lazy loading per trasa.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Teksty na sztywno, i18n „kiedy będzie potrzebne" | Dokładnie ten dług, który jest najdroższy do spłaty: ekstrakcja tekstów z kilkudziesięciu komponentów dotyka każdego widoku i psuje testy E2E. Koszt teraz jest marginalny. |
| Pełne i18n z tłumaczeniem angielskim już w v1 | Tłumaczenie treści bez odbiorcy to praca bez wartości; ryzyko, że tłumaczenie się rozjedzie i nikt tego nie zauważy. |
| Osobne aplikacje per język | Niedorzeczne: podwaja wdrożenia i utrzymanie dla hipotetycznej potrzeby. |
| `navigator.language` jako źródło języka | Użytkownik z angielskim systemem zobaczyłby angielski interfejs bez angielskich treści z bazy — gorsze niż konsekwentny polski. |

## Powiązane

- [ADR-0004](0004-ui-framework-vuetify.md) — i18n komponentów Vuetify (adaptery `v-intl`)
- Issues: `F-0x` (i18n), `T-0x` (test brakujących kluczy)
