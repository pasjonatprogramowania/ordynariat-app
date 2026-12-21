/**
 * Presety animacji interfejsu (ADR-0113, #367).
 *
 * Wspólny język ruchu aplikacji pielgrzyma: krótkie przejścia 150-300 ms,
 * wyłącznie `transform` i `opacity`. Plik nie importuje `motion-v` w runtime -
 * to zwykłe obiekty konfiguracji, więc może trafić także do grafu startowego.
 */

/** Czas najkrótszego przejścia (ms) - mikrointerakcje, np. naciśnięcie. */
export const MOTION_FAST_MS = 150
/** Domyślny czas przejścia (ms) - wejście kart i paneli. */
export const MOTION_BASE_MS = 200
/** Czas dłuższych wejść (ms) - sekcje i pełne listy. */
export const MOTION_SLOW_MS = 300

/** Krzywa wyjścia (ease-out): szybki start, łagodne zwolnienie. */
export const MOTION_EASE_OUT: [number, number, number, number] = [0.22, 1, 0.36, 1]
/** Krzywa wejścia i wyjścia - przejścia między dwoma stanami. */
export const MOTION_EASE_IN_OUT: [number, number, number, number] = [0.4, 0, 0.2, 1]

/**
 * Wartość `MotionConfig reduced-motion`: respektuj ustawienie systemu użytkownika.
 * Przy włączonym ograniczeniu ruchu motion wyłącza `transform`, a zostawia `opacity`.
 */
export const MOTION_REDUCED_MOTION = 'user'

/** Skala naciśnięcia karty lub kluczowej akcji. */
export const MOTION_PRESS_SCALE = 0.97

/** Opis przejścia w formacie motion-v (czas w sekundach). */
export interface MotionTransition {
  duration?: number
  ease?: [number, number, number, number]
  staggerChildren?: number
  delayChildren?: number
}

/** Przejście podstawowe. */
export const motionTransition: MotionTransition = {
  duration: MOTION_BASE_MS / 1000,
  ease: MOTION_EASE_OUT,
}

/** Przejście szybkie - naciśnięcia i małe panele. */
export const motionFast: MotionTransition = {
  duration: MOTION_FAST_MS / 1000,
  ease: MOTION_EASE_OUT,
}

/** Przejście wolniejsze - wejście sekcji. */
export const motionSlow: MotionTransition = {
  duration: MOTION_SLOW_MS / 1000,
  ease: MOTION_EASE_IN_OUT,
}

/** Wciśnięcie karty lub kluczowego przycisku. */
export const motionPress = { scale: MOTION_PRESS_SCALE }

/** Delikatne powiększenie pod kursorem - motion ignoruje hover na dotyku. */
export const motionHover = { scale: 1.01 }

/** Wejście przez zmianę przezroczystości - zostaje także przy ograniczonym ruchu. */
export const fadeVariants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: motionTransition },
}

/** Wejście z dołu - przy ograniczonym ruchu zostaje sama przezroczystość. */
export const fadeSlideUpVariants = {
  hidden: { opacity: 0, y: 8 },
  visible: { opacity: 1, y: 0, transition: motionTransition },
  exit: { opacity: 0, y: 8, transition: motionFast },
}

/** Panel lub menu: lekki zjazd z góry. */
export const fadeSlideDownVariants = {
  hidden: { opacity: 0, y: -4 },
  visible: { opacity: 1, y: 0, transition: motionFast },
  exit: { opacity: 0, y: -4, transition: motionFast },
}

/** Rodzic listy: kaskadowe wejście dzieci (krótkie opóźnienie, bez blokowania). */
export const listVariants = {
  hidden: {},
  visible: {
    transition: { ease: MOTION_EASE_OUT, staggerChildren: 0.04, delayChildren: 0.02 },
  },
}

/** Pozycja listy: wejście karty przy pierwszym pojawieniu się. */
export const listItemVariants = {
  hidden: { opacity: 0, y: 8 },
  visible: { opacity: 1, y: 0, transition: motionTransition },
}
