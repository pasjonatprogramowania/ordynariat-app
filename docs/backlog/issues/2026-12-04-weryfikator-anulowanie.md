## Zakres

**Tytuł:** `feat(web): anulowanie weryfikacji tłumaczenia`
**Etykiety:** `web`, `feature`, `tlumacz`
**Powiązane:** #356, ADR-0061

Weryfikacja tłumaczenia małym modelem (ADR-0061) na CPU trwa od kilku do kilkudziesięciu
sekund na fragment. W tym czasie przyciski „Przetłumacz" i przełączniki są zablokowane
i pielgrzym nie może przerwać sprawdzania (przegląd PR, runda 1, nit).

Proste odblokowanie UI nie wystarczy: nowe tłumaczenie w trakcie weryfikacji załadowałoby
m2m100 obok Qwen3 (dwa duże modele w pamięci telefonu) i mieszałoby wyniki dwóch przebiegów.

**Do zrobienia:**

- [ ] identyfikator przebiegu (`runId`) w wiadomościach `verify-*` workera; wyniki starego
      przebiegu ignorowane w `useLocalTranslator`;
- [ ] komunikat `cancel-verify`: worker kończy pętlę po bieżącym fragmencie, pozostałe
      fragmenty dostają stan „nie sprawdzono";
- [ ] przycisk „Przerwij sprawdzanie" (44×44, `data-testid="translator-verify-cancel"`);
- [ ] nowe tłumaczenie dopiero po potwierdzeniu zatrzymania weryfikatora (jeden model naraz).

**Kryteria akceptacji:**

- test: anulowanie w trakcie → pozostałe fragmenty `unchecked`, podsumowanie podaje ich liczbę;
- test: wiadomość z poprzedniego `runId` nie zmienia stanu;
- E2E na 360×640: przerwanie i ponowne tłumaczenie bez przeładowania strony.
