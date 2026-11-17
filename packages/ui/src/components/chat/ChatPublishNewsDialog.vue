<script setup lang="ts">
/**
 * Potwierdzenie publikacji wiadomości jako aktualności.
 * Sztab (admin/opiekun) widzi podgląd treści, może ją poprawić i dopiero
 * potem potwierdza - przypadkowe kliknięcie nie wrzuca wpisu do aktualności.
 */
import { QBtn, QCard, QCardActions, QCardSection, QDialog, QInput } from 'quasar'
import { computed, ref, watch } from 'vue'
import { useChatText } from './useChatText.js'

const props = withDefaults(
  defineProps<{
    modelValue: boolean
    title: string
    body: string
    /** `announcement` — ten sam formularz, ale dodaje ogłoszenie (Aktualności + wiadomość). */
    mode?: 'news' | 'announcement'
  }>(),
  { mode: 'news' },
)

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'confirm', payload: { title: string; body: string }): void
}>()

const { t } = useChatText()

const draftTitle = ref(props.title)
const draftBody = ref(props.body)

watch(
  () => props.modelValue,
  (open) => {
    if (!open) return
    draftTitle.value = props.title
    draftBody.value = props.body
  },
)

const canConfirm = computed(() => draftTitle.value.trim().length > 0 && draftBody.value.trim().length > 0)

const close = (): void => emit('update:modelValue', false)

const confirm = (): void => {
  if (!canConfirm.value) return
  emit('confirm', { title: draftTitle.value.trim(), body: draftBody.value.trim() })
  close()
}
</script>

<template>
  <QDialog
    :model-value="modelValue"
    data-testid="chat-publish-news-dialog"
    @update:model-value="
      (v) => {
        if (!v) close()
      }
    "
  >
    <QCard class="chat-publish-news-dialog">
      <QCardSection>
        <div class="text-h6">
          {{
            props.mode === 'announcement'
              ? t('chat.announcement.title', 'Dodaj ogłoszenie')
              : t('chat.publishNews.title', 'Opublikuj jako aktualność')
          }}
        </div>
        <div class="text-caption text-grey-7">
          {{
            props.mode === 'announcement'
              ? t(
                  'chat.announcement.hint',
                  'Treść pojawi się w Aktualnościach i jako wiadomość na czacie. Możesz ją jeszcze poprawić.',
                )
              : t(
                  'chat.publishNews.hint',
                  'Treść zostanie zapisana w zakładce Aktualności i będzie widoczna dla pielgrzymów. Możesz ją jeszcze poprawić.',
                )
          }}
        </div>
      </QCardSection>
      <QCardSection class="q-gutter-sm">
        <QInput
          v-model="draftTitle"
          outlined
          dense
          :label="t('chat.publishNews.titleField', 'Tytuł')"
          data-testid="chat-publish-news-title"
        />
        <QInput
          v-model="draftBody"
          outlined
          type="textarea"
          :rows="6"
          :label="t('chat.publishNews.bodyField', 'Treść')"
          data-testid="chat-publish-news-body"
        />
      </QCardSection>
      <QCardActions align="right">
        <QBtn flat no-caps :label="t('chat.publishNews.cancel', 'Anuluj')" @click="close" />
        <QBtn
          color="primary"
          unelevated
          no-caps
          :label="t('chat.publishNews.confirm', 'Opublikuj')"
          :disable="!canConfirm"
          data-testid="chat-publish-news-confirm"
          @click="confirm"
        />
      </QCardActions>
    </QCard>
  </QDialog>
</template>

<style scoped>
.chat-publish-news-dialog {
  width: min(94vw, 520px);
}
</style>
