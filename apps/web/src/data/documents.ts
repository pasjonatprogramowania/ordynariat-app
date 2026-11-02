/**
 * Dokumenty dostępne w aplikacji pielgrzyma.
 *
 * Pliki źródłowe leżą w `docs/to_display/` i są kopiowane do
 * `apps/web/public/documents/` skryptem `scripts/sync-documents.mjs`.
 */
export interface DocumentEntry {
  id: string
  name: string
  desc: string
  /** Ścieżka publiczna pliku; brak = dokument jeszcze niedostępny. */
  file?: string
}

const base = import.meta.env.BASE_URL

export const documents: DocumentEntry[] = [
  {
    id: 'nasza-sluzba-12-2025',
    name: 'Nasza służba 12/2025',
    desc: 'Materiał formacyjny Ordynariatu Polowego — grudzień 2025.',
    file: `${base}documents/NASZA_SLUZBA_12_2025.pdf`,
  },
  {
    id: 'regulamin',
    name: 'Regulamin pielgrzymki',
    desc: 'Zasady marszu i porządek dnia.',
  },
  {
    id: 'karta-uczestnika',
    name: 'Karta uczestnika',
    desc: 'Dane osobowe, kontakt ICE i informacje medyczne.',
  },
  {
    id: 'zgoda-rodo',
    name: 'Zgoda RODO',
    desc: 'Zgoda na przetwarzanie danych i wizerunku.',
  },
]
