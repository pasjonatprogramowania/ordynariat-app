<script setup lang="ts">
/**
 * Wspólne okno ustawiania kolejności elementów dla list paginowanych panelu (#500).
 * Wykorzystuje hybrydę uchwytu przeciągania + strzałek góra/dół z `@ordynariat/ui/ReorderList.vue`.
 */
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import ListSkeleton from '@ordynariat/ui/ListSkeleton.vue'
import ReorderList, { type ReorderItem } from '@ordynariat/ui/ReorderList.vue'
import { moveItem } from '@/utils/reorder'

const props = withDefaults(
  defineProps<{
    modelValue: boolean
    title: string
    items: readonly ReorderItem[]
    loading?: boolean
    saving?: boolean
  }>(),
  {
    loading: false,
    saving: false,
  },
)

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  save: [orderedIds: string[]]
}>()

const { t } = useI18n()
const localItems = ref<ReorderItem[]>([])

watch(
  () => [props.modelValue, props.items] as const,
  ([open, items]) => {
    if (open) localItems.value = items.map((item) => ({ ...item }))
  },
  { immediate: true },
)

const onMove = (id: string, toIndex: number): void => {
  localItems.value = moveItem(localItems.value, id, toIndex)
}
</script>

<template>
  <q-dialog
    :model-value="modelValue"
    :persistent="saving"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <q-card class="reorder-dialog__card column no-wrap" data-testid="reorder-dialog">
      <q-card-section class="row items-center justify-between q-pb-sm">
        <div class="text-h6">{{ title }}</div>
      </q-card-section>

      <q-card-section class="q-pt-none q-pb-sm">
        <p
          class="text-body2 text-grey-7 q-mb-none row items-center q-gutter-xs"
          data-testid="reorder-dialog-hint"
        >
          <q-icon name="mdi-drag-vertical" size="18px" />
          <span>{{ t('reorder.hint') }}</span>
        </p>
      </q-card-section>

      <q-separator />

      <q-card-section class="col reorder-dialog__body q-pa-sm">
        <ListSkeleton v-if="loading" :rows="4" />
        <p v-else-if="localItems.length === 0" class="text-body2 text-grey-7 q-pa-md q-mb-none">
          {{ t('reorder.empty') }}
        </p>
        <ReorderList
          v-else
          :items="localItems"
          test-id-prefix="reorder-dialog"
          :disabled="saving"
          separator
          :move-up-label="(item: ReorderItem) => t('reorder.moveUp', { title: item.label })"
          :move-down-label="(item: ReorderItem) => t('reorder.moveDown', { title: item.label })"
          @move="onMove"
        >
          <template #default="{ item }">
            <span class="text-body1">{{ item.label }}</span>
          </template>
        </ReorderList>
      </q-card-section>

      <q-separator />

      <q-card-actions align="right" class="reorder-dialog__actions q-pa-md q-gutter-sm">
        <q-btn
          flat
          no-caps
          class="reorder-dialog__btn"
          :label="t('common.cancel')"
          :disable="saving"
          data-testid="reorder-dialog-cancel"
          @click="emit('update:modelValue', false)"
        />
        <q-btn
          color="primary"
          no-caps
          class="reorder-dialog__btn"
          :label="t('common.save')"
          :loading="saving"
          :disable="loading || saving || localItems.length < 2"
          data-testid="reorder-dialog-save"
          @click="
            emit(
              'save',
              localItems.map((item) => item.id),
            )
          "
        />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>

<style scoped>
.reorder-dialog__card {
  width: min(560px, 96vw);
  max-width: 96vw;
  max-height: 90vh;
}
.reorder-dialog__body {
  overflow-y: auto;
  min-height: 120px;
}
.reorder-dialog__actions {
  padding-bottom: calc(16px + env(safe-area-inset-bottom));
}
.reorder-dialog__btn {
  min-width: 44px;
  min-height: 44px;
}
</style>
