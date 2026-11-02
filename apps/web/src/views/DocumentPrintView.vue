<script setup lang="ts">
/** Strona wydruku dokumentu - osadza PDF i otwiera okno drukowania. */
import { computed, onMounted, onUnmounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import { documents } from '@/data/documents'

const { t } = useI18n()
const route = useRoute()

const doc = computed(() => documents.find((entry) => entry.id === route.params.id) ?? null)
let printed = false
let fallback: number | undefined

const print = (): void => {
  printed = true
  window.print()
}

const printOnce = (): void => {
  if (printed || !doc.value?.file) return
  print()
}

onMounted(() => {
  if (doc.value?.file) fallback = window.setTimeout(printOnce, 1500)
})

onUnmounted(() => {
  if (fallback !== undefined) window.clearTimeout(fallback)
})
</script>

<template>
  <q-page padding>
    <div class="row items-center q-gutter-sm q-mb-md utd-print-toolbar">
      <q-btn flat no-caps icon="mdi-arrow-left" :label="t('common.back')" :to="{ name: 'dokumenty' }" />
      <q-btn
        color="primary"
        no-caps
        icon="mdi-printer-outline"
        :label="t('documents.print')"
        @click="print"
      />
      <span class="text-caption text-grey-7">{{ t('documents.printHint') }}</span>
    </div>

    <iframe v-if="doc?.file" :src="doc.file" :title="doc.name" class="utd-print-frame" @load="printOnce" />
    <EmptyState v-else :title="t('documents.preparing')" />
  </q-page>
</template>

<style scoped>
.utd-print-frame {
  width: 100%;
  height: calc(100dvh - 150px);
  border: 0;
}

@media print {
  :global(.q-header),
  :global(.q-footer),
  :global(.q-drawer),
  :global(.q-banner),
  :global([data-testid='network-status-bar']) {
    display: none !important;
  }

  :global(.q-layout),
  :global(.q-page-container) {
    height: auto !important;
    overflow: visible !important;
  }

  :global(.q-page) {
    min-height: 0 !important;
    padding: 0 !important;
  }

  .utd-print-toolbar {
    display: none !important;
  }

  .utd-print-frame {
    height: 100vh;
    border: 0;
  }
}
</style>
