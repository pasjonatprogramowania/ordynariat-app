/**
 * Treści klauzul zgód - jedno źródło wersji (R-02).
 *
 * Zmiana treści klauzuli MUSI podnieść CONSENT_VERSION. Wersja jest zapisywana
 * razem ze zgodą, więc bez podniesienia nie da się wykazać, na co użytkownik
 * się zgodził. Treść prawna per pielgrzymka jest konfigurowalna linkiem
 * `pilgrimages.privacy_policy_url` - system nie wymyśla treści prawnych.
 */

export const CONSENT_VERSION = '2026-10-11-v1'

export interface ConsentText {
  /** Krótki tytuł sekcji w formularzu. */
  title: string
  /** Treść klauzuli widoczna pod checkboxem. */
  body: string
  /** Czy zgoda jest wymagana do zapisu. */
  required: boolean
}

export const CONSENT_TEXTS = {
  processing: {
    title: 'Przetwarzanie danych w celu zapisu',
    body: 'Wyrażam zgodę na przetwarzanie moich danych osobowych przez organizatora pielgrzymki w celu przyjęcia i obsługi zapisu. Dane będą przechowywane przez 12 miesięcy od zakończenia pielgrzymki. Zgodę mogę wycofać w każdej chwili w sekcji „Moje konto”.',
    required: true,
  },
  health: {
    title: 'Dane o zdrowiu (art. 9 RODO)',
    body: 'Wyrażam wyraźną zgodę na przetwarzanie informacji o moim zdrowiu w celu zapewnienia opieki i bezpieczeństwa podczas pielgrzymki. Zgoda jest dobrowolna, ale bez niej nie możemy przyjąć informacji o ograniczeniach zdrowotnych.',
    required: false,
  },
  image: {
    title: 'Wizerunek',
    body: 'Wyrażam zgodę na wykorzystanie mojego wizerunku w materiałach dokumentacyjnych i promocyjnych pielgrzymki. Zgoda jest dobrowolna i niezależna od zgody na przetwarzanie danych.',
    required: false,
  },
} as const satisfies Record<string, ConsentText>

export type ConsentKind = keyof typeof CONSENT_TEXTS
