<script setup lang="ts">
/**
 * Funkcje aplikacji dla grupy (ADR-0093, #471): admin wyłącza zakładki aplikacji pielgrzyma
 * dla jednej grupy. Przełącznik włączony = funkcja dostępna. Zapis wysyła tylko
 * `disabled_features` z wersją rekordu (`expectedUpdatedAt`); błąd → komunikat i przeładowanie.
 */
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Notify } from 'quasar'
import { APP_FEATURE_IDS } from '@ordynariat/shared'
import type { AppFeatureId, Group } from '@ordynariat/shared'
import { adminRepos } from '@/stores/adminSession'

const { t } = useI18n()

const props = defineProps<{ modelValue: boolean; group: Group }>()
const emit = defineEmits<{ (e: 'update:modelValue', value: boolean): void; (e: 'saved'): void }>()

const disabled = ref<AppFeatureId[]>([])
const busy = ref(false)

watch(
  () => [props.modelValue, props.group] as const,
  ([open]) => {
    if (open) disabled.value = [...(props.group.disabledFeatures ?? [])]
  },
  { immediate: true },
)

const isEnabled = (id: AppFeatureId): boolean => !disabled.value.includes(id)

const setEnabled = (id: AppFeatureId, enabled: boolean): void => {
  disabled.value = enabled ? disabled.value.filter((item) => item !== id) : [...disabled.value, id]
}

const close = (): void => emit('update:modelValue', false)

const save = async (): Promise<void> => {
  if (busy.value) return
  busy.value = true
  try {
    const ordered = APP_FEATURE_IDS.filter((id) => disabled.value.includes(id))
    const result = await adminRepos.groups.updateDisabledFeatures(
      props.group.id,
      ordered,
      props.group.updatedAt,
    )
    if (!result.ok) {
      Notify.create({ type: 'negative', message: t('groupFeatures.saveFailed') })
      emit('saved')
      return
    }
    Notify.create({ type: 'positive', message: t('groupFeatures.saved') })
    emit('saved')
    close()
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <q-dialog :model-value="props.modelValue" persistent @update:model-value="close">
    <q-card class="admin-dialog-card" data-testid="admin-group-features">
      <q-card-section>
        <div class="text-h6">{{ t('groupFeatures.title', { name: props.group.name }) }}</div>
        <div class="text-body2 text-grey-7">{{ t('groupFeatures.hint') }}</div>
      </q-card-section>
      <q-card-section class="admin-dialog-body">
        <q-list>
          <q-item v-for="id in APP_FEATURE_IDS" :key="id" tag="label" style="min-height: 44px">
            <q-item-section>
              <q-item-label>{{ t(`groupFeatures.features.${id}`) }}</q-item-label>
            </q-item-section>
            <q-item-section side>
              <q-toggle
                :model-value="isEnabled(id)"
                :aria-label="t(`groupFeatures.features.${id}`)"
                :data-testid="`admin-group-feature-${id}`"
                style="min-width: 44px; min-height: 44px"
                @update:model-value="(value) => setEnabled(id, Boolean(value))"
              />
            </q-item-section>
          </q-item>
        </q-list>
      </q-card-section>
      <q-card-actions class="admin-dialog-actions" align="right">
        <q-btn flat no-caps :label="t('common.cancel')" style="min-height: 44px" @click="close" />
        <q-btn
          color="primary"
          no-caps
          :label="t('common.save')"
          :loading="busy"
          style="min-height: 44px"
          data-testid="admin-group-features-save"
          @click="save"
        />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>
