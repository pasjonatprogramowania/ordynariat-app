<script setup lang="ts">
/**
 * Pole kodu OTP - wspólne dla aplikacji pielgrzyma i panelu organizatora.
 * Kod ma zawsze 6 cyfr, a klawiatura telefonu pokazuje wyłącznie cyfry.
 */
import { useI18n } from 'vue-i18n'
import { QInput } from 'quasar'

withDefaults(
  defineProps<{
    /** Długość kodu - kontrakt OTP to 6 cyfr (ADR-0003). */
    length?: number
    /** Blokada pola podczas wysyłania kodu. */
    disabled?: boolean
  }>(),
  { length: 6, disabled: false },
)

const { t } = useI18n()
const model = defineModel<string>({ required: true })

const emit = defineEmits<{
  /** Użytkownik zatwierdził kod klawiszem Enter. */
  submit: []
}>()
</script>

<template>
  <QInput
    v-model="model"
    :label="t('auth.codeLabel')"
    :disable="disabled"
    :maxlength="length"
    inputmode="numeric"
    autocomplete="one-time-code"
    outlined
    @keyup.enter="emit('submit')"
  />
</template>
