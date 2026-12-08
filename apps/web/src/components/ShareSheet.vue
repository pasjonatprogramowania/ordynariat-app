<script setup lang="ts">
/** Mobilna karta udostępniania linku do konkretnego utworu albo modlitwy. */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { notifyLater } from '@/app/notifyLater'
import { useClipboard } from '@ordynariat/ui'

const props = defineProps<{
  modelValue: boolean
  title: string
  url: string
}>()

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
}>()

const { t } = useI18n()
const copied = ref(false)
const canNativeShare = computed(
  () => typeof navigator !== 'undefined' && typeof navigator.share === 'function',
)

const close = (): void => {
  copied.value = false
  emit('update:modelValue', false)
}

const { copy: copyToClipboard } = useClipboard()

const copy = async (): Promise<void> => {
  const ok = await copyToClipboard(props.url, {
    successMessage: t('share.copied'),
    failureMessage: t('share.copyFailed'),
  })
  if (!ok) return
  copied.value = true
  window.setTimeout(() => (copied.value = false), 2000)
}

const nativeShare = async (): Promise<void> => {
  try {
    await navigator.share({ title: props.title, url: props.url })
  } catch (error) {
    // Anulowanie przez użytkownika to nie błąd; reszcie nie udajemy sukcesu.
    if (error instanceof DOMException && error.name === 'AbortError') return
    notifyLater({ type: 'warning', message: t('share.failed') })
  }
}
</script>

<template>
  <q-dialog
    :model-value="modelValue"
    position="bottom"
    transition-show="slide-up"
    transition-hide="slide-down"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <q-card class="utd-share-sheet q-pa-md">
      <div class="row items-center justify-between q-mb-sm">
        <div>
          <div class="text-caption text-grey-7">{{ t('share.title') }}</div>
          <div class="text-subtitle1">{{ title }}</div>
        </div>
        <q-btn flat round icon="mdi-close" :aria-label="t('common.close')" @click="close" />
      </div>

      <q-input :model-value="url" readonly outlined :label="t('share.link')" class="q-mb-md">
        <template #append><q-icon name="mdi-link-variant" /></template>
      </q-input>

      <q-banner v-if="!url" data-testid="share-unavailable" dense class="bg-warning text-white q-mb-md">
        {{ t('share.unavailable') }}
      </q-banner>

      <div v-if="url" class="row q-gutter-sm">
        <q-btn
          color="primary"
          no-caps
          icon="mdi-content-copy"
          data-testid="share-copy"
          :label="copied ? t('share.copied') : t('share.copy')"
          @click="copy"
        />
        <q-btn
          v-if="canNativeShare"
          outline
          color="primary"
          no-caps
          icon="mdi-share-variant"
          :label="t('share.native')"
          @click="nativeShare"
        />
      </div>
    </q-card>
  </q-dialog>
</template>

<style scoped>
.utd-share-sheet {
  width: 100%;
  max-width: 560px;
  border-radius: 16px 16px 0 0;
}
</style>
