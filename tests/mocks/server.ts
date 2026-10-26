/**
 * Serwer MSW w trybie node (T-05).
 *
 * `onUnhandledRequest: 'error'` - każde żądanie bez handlera FAILUJE test
 * z wypisanym URL-em. Dzięki temu brak mocka jest widoczny od razu,
 * a test nie "przechodzi", nie wykonując żadnego żądania.
 */
import { setupServer } from 'msw/node'
import { handlers } from './handlers.js'

export const server = setupServer(...handlers)

/**
 * Opcje `listen` wymuszające błąd przy nieobsłużonym żądaniu (T-05).
 * MSW 3 nazywa tę opcję `onUnhandledFrame` (dawniej `onUnhandledRequest`).
 */
export const listenOptions = { onUnhandledFrame: 'error' } as const
