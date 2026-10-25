/**
 * Wejście aplikacji: najpierw maluje się app shell z `index.html`,
 * dopiero po pierwszej klatce ładujemy resztę (P-09).
 *
 * Ten plik nie importuje Vue ani Quasara - jego zadaniem jest tylko
 * zaplanować start, żeby LCP nie czekało na wykonanie całego bundla.
 */
const start = (): void => {
  void import('./bootstrap').then(({ bootstrap }) => bootstrap())
}

// Dwie klatki: pierwsza maluje shell, druga startuje aplikację poza ścieżką renderu.
requestAnimationFrame(() => requestAnimationFrame(start))
