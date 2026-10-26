/** Powiadomienie bez wciągania pluginu Notify do bieżącego chunku (issue #168). */
import type { QNotifyCreateOptions } from 'quasar'

export const notifyLater = (options: QNotifyCreateOptions | string): void => {
  void import('./notify').then(({ notify }) => notify(options))
}
