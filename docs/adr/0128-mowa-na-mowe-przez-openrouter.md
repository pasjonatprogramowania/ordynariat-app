# ADR-0128: Mowa na mowę jako podstawa tłumaczenia mszy, OpenRouter jako domyślny dostawca

- **Status:** Zatwierdzony
- **Data:** 2026-12-24
- **Decydenci:** właściciel (kierunek i dostawca), agent (granice wynikające z dokumentacji i pomiarów)
- **Dotyczy:** `apps/broadcaster`, `apps/broadcaster-desktop`
- **Zmienia:** domyślny zestaw z [ADR-0122](0122-modele-gemini-w-presecie-nadawcy.md) i status trybu dodatkowego z [ADR-0124](0124-tlumaczenie-mowa-na-mowe-gemini.md)

## Kontekst

Dziś domyślny tor online składa się z trzech kroków: rozpoznanie, tłumaczenie i synteza przez Gemini. Próba
z 2026-12-24 na nagraniu mszy pokazała dwa problemy:

- Synteza Gemini na progu Tier 1 ma limit 100 żądań na dobę na model. Każde zdanie to jedno żądanie, więc głos
  zamilkł po ok. 11 minutach (część limitu zużyły wcześniejsze próby).
- Tor trzech kroków czeka na koniec zdania i ma trzy miejsca, w których może zawieść.

OpenRouter daje jednym kluczem dostęp do wielu modeli mowa na mowę, więc zmiana modelu nie wymaga nowego konta.

## Decyzja

Przyjmujemy mowę na mowę jako podstawowy sposób tłumaczenia mszy, a OpenRouter jako domyślnego dostawcę online.

1. Nowe prace nad jakością i opóźnieniem dotyczą najpierw trybu mowa na mowę. Tor rozpoznanie, tłumaczenie, synteza
   zostaje jako wybór ręczny i jest tylko utrzymywany.
2. Gemini przestaje być domyślnym dostawcą z powodu limitu dobowego. Zostaje do wyboru.
3. Domyślny model wybieramy na podstawie pomiaru. Model musi obsługiwać polski. Porównujemy liczbę błędów względem
   tego samego tłumaczenia wzorcowego, opóźnienie i koszt godziny. Tą samą miarą sprawdzamy modele lokalne.
4. Do czasu tego wyboru kod zachowuje obecne ustawienie domyślne. Zapisane ustawienia nadawców się nie zmieniają.
5. Awaria nie przełącza sama na inny model ani dostawcę, bo to inny koszt i inny głos (jak w ADR-0124, pkt 6).
6. Klucz leży tylko w magazynie systemowym i idzie wyłącznie w nagłówku.

## Konsekwencje

### Pozytywne

- Jeden klucz wystarcza do wielu modeli, a wymiana modelu nie wymaga nowej umowy z dostawcą.
- Limit dobowy syntezy Gemini nie zatrzymuje nadawania.

### Negatywne / koszty

- Realtime w OpenRouter jest w wersji alfa: adres, modele, ceny i limity mogą się zmienić bez zapowiedzi.
- Sesja trwa najwyżej 30 minut, więc podczas mszy trzeba ją odnawiać bez luki w dźwięku.
- OpenRouter blokuje 0,50 USD salda na każdą otwartą sesję i nalicza opłaty na bieżąco. Brak środków kończy nadawanie.
- Większość tych modeli to asystenci rozmowy, a nie tłumacze symultaniczni. Mogą odpowiadać zamiast tłumaczyć
  i czekać na koniec wypowiedzi. Dlatego punkt 3 wymaga pomiaru.
- Dźwięk przechodzi przez dodatkowego pośrednika.
- Bez tekstu pośredniego trudniej poprawić pojedyncze słowa i odfiltrować śpiew.

### Neutralne

- Bezpośrednie połączenie z Inworld i Gemini zostaje dostępne.
- Limity i ceny poszczególnych modeli nadal ustalają ich dostawcy.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Gemini jako domyślny z wyższym progiem konta | Wymaga zmiany konta u każdego nadawcy i wiąże nas z jednym dostawcą. |
| Tor trzech kroków jako podstawa | Czeka na koniec zdania, a każdy krok ma własne limity i awarie. |
| Tylko model lokalny | Nie znaleźliśmy jeszcze modelu mowa na mowę z polskim, który zmieści się na karcie 8 GB. Sprawdzamy dalej. |

## Powiązane

- Issues: #669, #671, #672, #853, #854, #855
- Dokumentacja: [OpenRouter Realtime](https://openrouter.ai/docs/guides/overview/multimodal/realtime.md) (odczyt 2026-12-24)
