# ADR-0081: Historia rozmów asystenta w urządzeniu

- **Status:** Zastąpiony przez ADR-0105
- **Data:** 2026-12-11
- **Decydenci:** właściciel repozytorium (zatwierdzenie przez merge PR); zmiana retencji w rejestrze RODO do zatwierdzenia przez administratora danych
- **Dotyczy:** [ADR-0064](0064-asystent-ai-lokalny-model-openrouter-rag.md) pkt 5, [`docs/architecture/rodo.md`](../architecture/rodo.md) cel 14, `apps/web/src/features/assistant/storage.ts`, `apps/web/src/features/assistant/useAssistantChat.ts`

## Kontekst

ADR-0064 pkt 5 przewiduje jedną rozmowę na tryb (`local`, `default`) w IndexedDB. „Nowa rozmowa”
kasuje poprzednią po potwierdzeniu. Pielgrzymi wracają do wcześniejszych odpowiedzi (plan, dojazd,
wyszukane informacje), a skasowana rozmowa wymaga ponownego pytania — w trybie OpenRouter to
ponowne wysłanie danych i koszt po stronie użytkownika.

Ograniczenia:
- dane zostają wyłącznie w urządzeniu (bez PocketBase, logów i kolejki offline), jak w ADR-0064;
- rejestr RODO (cel 14) określa dziś retencję historii „do «Nowa rozmowa», wyłączenia lub wylogowania”;
- bez nowej zależności i bez zmiany wersji bazy IndexedDB (magazyn klucz–wartość już istnieje);
- historia z modelu w telefonie nie może trafić do OpenRoutera i odwrotnie (osobne tryby).

## Decyzja

Przyjmujemy archiwum zakończonych rozmów w istniejącym magazynie `conversations` bazy
`ordynariat-assistant`, osobno dla każdego trybu:

1. Klucz `archive:<chatId>` (`archive:local`, `archive:default`) przechowuje listę wpisów
   `{ id, title, updatedAt, messages }`, najnowsze pierwsze, **najwyżej 20** na tryb; starsze wypadają.
   Tytuł to początek pierwszego pytania użytkownika (do 80 znaków). Wiadomości jak w historii
   bieżącej (najwyżej 200, bez proxy Vue).
2. „Nowa rozmowa” przenosi niepustą bieżącą rozmowę do archiwum i zaczyna pustą — **bez okna
   potwierdzenia**, bo nic nie jest usuwane.
3. Panel „Historia rozmów” pokazuje archiwum bieżącego trybu. Otwarcie wpisu archiwizuje bieżącą
   (niepustą) rozmowę i przywraca wybraną jako bieżącą (wpis znika z archiwum). Usunięcie wpisu
   wymaga potwierdzenia.
4. Retencja: archiwum znika przy wylogowaniu (`clearAssistantData` czyści cały magazyn), a archiwum
   trybu OpenRouter także przy wyłączeniu OpenRoutera (razem z bieżącą historią i kluczem).
5. Odczyt archiwum odrzuca wpisy o złym kształcie (jak `isMessage` w ADR-0064); błąd magazynu
   nigdy nie przerywa rozmowy.

## Konsekwencje

### Pozytywne
- Pielgrzym wraca do wcześniejszych odpowiedzi bez ponownego pytania (i bez ponownego wysyłania
  danych do OpenRoutera).
- Bez migracji IndexedDB, bez nowej zależności; wylogowanie i wyłączenie czyszczą wszystko jak dotąd.

### Negatywne / koszty
- Dłuższa retencja treści rozmów w urządzeniu (do wylogowania zamiast do „Nowa rozmowa”) — wymaga
  aktualizacji rejestru RODO (cel 14) i zatwierdzenia przez administratora danych.
- Do 20 rozmów × 200 wiadomości na tryb w IndexedDB (rzędu pojedynczych MB w skrajnym przypadku).

### Neutralne
- Archiwum nie jest synchronizowane między urządzeniami.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Osobny `useChat` na każdą rozmowę (id rozmowy jako klucz) | Wymaga indeksu rozmów i przemontowania czatu przy każdej zmianie; archiwum przy stałym `chatId` daje to samo prościej. |
| Nowy magazyn obiektów IndexedDB | Zmiana `DB_VERSION` i migracja dla danych, które mieszczą się w obecnym magazynie klucz–wartość. |
| Historia w PocketBase | Treść rozmów opuszczałaby urządzenie; sprzeczne z ADR-0064 i rejestrem RODO. |
| Bez limitu liczby rozmów | Nieograniczony wzrost danych w telefonie. |

## Powiązane

- Issues: #358
- Dokumentacja: [`docs/architecture/rodo.md`](../architecture/rodo.md) (cel 14)
