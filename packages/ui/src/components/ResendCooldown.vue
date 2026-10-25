<script setup lang="ts">
/**
 * Przycisk ponownego wysłania kodu z licznikiem - wspólny dla obu aplikacji.
 * `resendAvailableAt` przyjmuje znacznik czasu w ms albo datę ISO.
 */
import { computed, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { QBtn } from 'quasar'

const props = withDefaults(
  defineProps<{
    /** Moment, od którego można poprosić o kolejny kod. */
    resendAvailableAt: number | string
    /** Wysyłka w toku - przycisk pokazuje spinner. */
    loading?: boolean
  }>(),
  { loading: false },
)

const emit = defineEmits<{
  /** Użytkownik poprosił o nowy kod. */
  resend: []
}>()

const { t } = useI18n()
const now = ref(Date.now())
const timer = window.setInterval(() => (now.value = Date.now()), 1000)
onUnmounted(() => window.clearInterval(timer))

const availableAt = computed(() =>
  typeof props.resendAvailableAt === 'string'
    ? Date.parse(props.resendAvailableAt) || 0
    : props.resendAvailableAt,
)

const secondsLeft = computed(() => Math.max(0, Math.ceil((availableAt.value - now.value) / 1000)))
</script>

<template>
  <QBtn
    flat
    color="primary"
    no-caps
    class="full-width q-mt-sm"
    :loading="loading"
    :disable="secondsLeft > 0"
    :label="secondsLeft > 0 ? t('auth.cooldown', { seconds: secondsLeft }) : t('auth.resend')"
    @click="emit('resend')"
  />
</template>
