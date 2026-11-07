<script setup lang="ts">
/**
 * Pasek akcji zbiorczych pod tabelą (multi-select jak w Uczestnikach).
 * Pokazuje wyłącznie intencje (emity) — potwierdzenie „czy jesteś pewny"
 * i wykonanie należą do widoku (QDialog z liczbą przed każdą akcją).
 */
import { useI18n } from 'vue-i18n'

defineProps<{
  /** Liczba zaznaczonych (0 chowa pasek). */
  count: number
  /** Pokaż przycisk przypisania (tylko panele z celem). */
  showAssign?: boolean
  /** Etykieta przypisania (np. nazwa grupy docelowej w widoku). */
  assignLabel?: string
  /** Pokaż przycisk publikacji (tylko treści z is_published). */
  showPublish?: boolean
  /** Etykieta publikacji (Opublikuj / Wycofaj wg stanu). */
  publishLabel?: string
}>()

defineEmits<{
  (e: 'delete'): void
  (e: 'assign'): void
  (e: 'publish'): void
}>()

const { t } = useI18n()
</script>

<template>
  <div v-if="count > 0" class="row items-center q-gutter-sm q-mb-md" data-testid="bulk-bar">
    <span class="text-body2">{{ t('bulk.selected', { count }) }}</span>
    <q-btn
      flat
      no-caps
      color="negative"
      icon="mdi-delete"
      style="min-height: 44px"
      :label="t('bulk.delete')"
      data-testid="bulk-delete"
      @click="$emit('delete')"
    />
    <q-btn
      v-if="showAssign"
      outline
      no-caps
      color="primary"
      icon="mdi-folder-move"
      style="min-height: 44px"
      :label="assignLabel ?? t('bulk.assign')"
      data-testid="bulk-assign"
      @click="$emit('assign')"
    />
    <q-btn
      v-if="showPublish"
      outline
      no-caps
      color="primary"
      icon="mdi-publish"
      style="min-height: 44px"
      :label="publishLabel"
      data-testid="bulk-publish"
      @click="$emit('publish')"
    />
  </div>
</template>
