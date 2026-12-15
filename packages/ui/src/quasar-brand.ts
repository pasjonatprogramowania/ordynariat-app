/**
 * Paleta barw marki i domyślne ustawienia wtyczek Quasara.
 *
 * Źródło prawdy: niezmienniki designu (AGENTS.md § 8.3) oraz ADR-0015. Z tych kolorów Quasar generuje klasy
 * `bg-primary`, `text-negative` itd. - własnych klas CSS nie dodajemy.
 */
import type { QDialogOptions, QuasarUIConfiguration } from 'quasar'

/** Tło dokumentu - jedno źródło dla obu aplikacji i early theme (audyt #414). */
const BRAND_BACKGROUND_LIGHT = '#D2D1CB'
const BRAND_BACKGROUND_DARK = '#121212'

/** Kolor tła dokumentu (`html`/`body`) dla wybranego motywu. */
export const themeBackground = (dark: boolean): string =>
  dark ? BRAND_BACKGROUND_DARK : BRAND_BACKGROUND_LIGHT

/** Motyw jasny - paleta bazowa Ordynariatu. */
export const ordinariatBrand: NonNullable<QuasarUIConfiguration['brand']> = {
  primary: '#34474D',
  secondary: '#1A1A00',
  accent: '#516169',
  dark: '#1A1A1A',
  positive: '#2E6B4F',
  negative: '#BA1A1A',
  info: '#516169',
  warning: '#8A6D1F',
  // Kolory własne (poza paletą Quasara) - dostępne jako `bg-*` / `text-*`.
  background: BRAND_BACKGROUND_LIGHT,
  // Karty i szuflada: przygaszona biel zamiast #fff (czysta biel męczy oczy).
  surface: '#D9D8D2',
}

/**
 * Motyw ciemny - wartości dopasowane do ciemnego tła, nie kopie jasnych.
 * Ten sam odcień `primary` na ciemnym tle byłby nieczytelny.
 */
export const ordinariatDarkBrand: NonNullable<QuasarUIConfiguration['brand']> = {
  // primary jest tłem nagłówka/stopki i przycisków (biały tekst) - musi być
  // ciemniejszy niż wersja jasna, inaczej biały tekst znika (kontrast 5,5:1).
  primary: '#516169',
  secondary: '#C9C08A',
  // accent: linki i akcenty tekstowe na ciemnym tle (kontrast > 6:1).
  accent: '#93A7B1',
  // `dark` to powierzchnia komponentów z klasą q-dark (karty, szuflada).
  dark: '#1D2328',
  positive: '#6FBF92',
  negative: '#E08585',
  info: '#9DB4BE',
  warning: '#D8B96A',
  background: BRAND_BACKGROUND_DARK,
  surface: '#1D2328',
}

/** Domyślne ustawienia komunikatów (wtyczka Notify). */
export const ordinariatNotifyOptions: NonNullable<QuasarUIConfiguration['notify']> = {
  position: 'top',
  timeout: 4000,
  textColor: 'white',
}

/** Domyślne ustawienia okien dialogowych (wtyczka Dialog). */
export const ordinariatDialogOptions: QDialogOptions = {
  stackButtons: true,
}
