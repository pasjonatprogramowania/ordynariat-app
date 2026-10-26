/** Warstwa tłumaczeń panelu - w v1 tylko polski (ADR-0008). */
import { createI18n } from 'vue-i18n'
import pl from '@/locales/pl.json'
import sharedPl from '@ordynariat/shared/locales/pl.json'
import { polishDateTimeFormats, polishNumberFormats, polishPluralRule } from '@ordynariat/shared/i18n'

export const i18n = createI18n({
  legacy: false,
  locale: 'pl',
  fallbackLocale: 'pl',
  messages: {
    pl: {
      ...pl,
      validation: { ...(pl as { validation?: object }).validation, ...sharedPl.validation },
    },
  },
  pluralRules: { pl: polishPluralRule },
  datetimeFormats: { pl: polishDateTimeFormats },
  numberFormats: { pl: polishNumberFormats },
})

export default i18n
