# ADR-0150: Polski głos w trybie lokalnym

- **Status:** Proponowany
- **Data:** 2026-12-27
- **Decydenci:** właściciel (wybór głosu po odsłuchu), agent (sposób wdrożenia, do akceptacji w PR)
- **Dotyczy:** `apps/broadcaster/src/local_adapters.rs`, `apps/broadcaster/data/`, issue #672
- **Rozszerza:** [ADR-0116](0116-lokalne-silniki-stt-mt-tts-nadawcy.md) (punkt 3), [ADR-0130](0130-lokalny-tor-trzech-modeli-z-filtrem.md)

## Kontekst

W próbie na żywo 2026-12-27 głos Chatterbox czasem mówił po polsku z wyraźnym amerykańskim akcentem. Program używał głosu wbudowanego w model.

Chatterbox naśladuje głos i wymowę z krótkiej próbki. Właściciel odsłuchał te same zdania głosem wbudowanym i trzema głosami z polskich próbek. Wybrał „polski głos 1”.

## Decyzja

1. W trybie lokalnym na karcie zdania po polsku mówi głos z polskiej próbki. Inne języki zostają przy głosie wbudowanym, bo próbka przeniosłaby na nie polski akcent.
2. Próbka to 9 s nagrania [LibriVox](https://archive.org/details/lalka_tom_3_1509_librivox) (plik `lalkavol3_21_prus.mp3`). Nagranie jest w domenie publicznej i [wolno go używać dowolnie](https://librivox.org/pages/public-domain/).
3. Do repozytorium trafia gotowy profil głosu dla `tts-server` v0.1.0 (150 kB), a nie próbka. Program ma go w sobie i przy starcie zapisuje w katalogu `voices` obok modeli.
4. Gdy serwer nie zna głosu, zdanie mówi głos wbudowany. Zdanie nie może przepaść przez brak profilu.
5. Głos na procesorze ([ADR-0134](0134-tryb-lokalny-bez-karty-graficznej.md)) i głosy online się nie zmieniają.

## Konsekwencje

### Pozytywne

- Głos brzmi po polsku, bez dodatkowego pobierania.

### Negatywne / koszty

- Głos przypomina prawdziwą osobę, która nagrała książkę dla LibriVox. Licencja na to pozwala, ale tej osoby nie pytaliśmy. Nie podajemy jej nazwiska ani nie sugerujemy, że czyta mszę. Gdyby zgłosiła sprzeciw, zmieniamy głos.
- Profil pasuje do przypiętej wersji `tts-server`. Zmiana wersji wymaga sprawdzenia, czy serwer nadal go czyta.
- Repozytorium i program rosną o 150 kB.

### Neutralne

- W próbie (9 zdań po 3 razy) ponowne rozpoznanie mowy myliło 0,8% liter zamiast 2,5%. Zdania były o ok. 9% dłuższe, a przygotowanie zdania trwało 1,09 s zamiast 0,98 s (mediana).

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Głos wbudowany | Amerykański akcent. |
| Polskie głosy 2 i 3 | Właściciel wybrał głos 1. |
| Tworzenie profilu z próbki przy każdym starcie | Wydłuża start, a wynik jest ten sam. |
| Wybór głosu w oknie | Nikt o niego nie prosił. |

## Powiązane

- Issues: #672
- [ADR-0106](0106-zrodlo-modeli-nadawcy.md)
