<script setup lang="ts">
/**
 * Wybór opiekuna grupy spośród uczestników aktywnej pielgrzymki.
 *
 * Emituje wybrany identyfikator (`update:modelValue`) oraz pełny rekord
 * (`picked`), żeby formularz mógł pokazać kontakt read-only bez drugiego
 * żądania. Bez dialogu tworzenia - opiekun musi być uczestnikiem.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Participant } from '@ordynariat/shared'
import { adminRepos } from '@/stores/adminSession'

const props = defineProps<{
  modelValue: string | null
  pilgrimageId: string
  label?: string
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: string | null): void
  (e: 'picked', participant: Participant | null): void
}>()

const { t } = useI18n()

const participants = ref<Participant[]>([])
const loading = ref(false)
const error = ref('')
const search = ref('')

const filtered = computed(() => {
  const query = search.value.trim().toLowerCase()
  const list = participants.value
  if (!query) return list
  return list.filter((participant) =>
    `${participant.firstName} ${participant.lastName} ${participant.phone} ${participant.email}`
      .toLowerCase()
      .includes(query),
  )
})

const options = computed(() =>
  filtered.value.map((participant) => ({
    label: `${participant.firstName} ${participant.lastName} — ${participant.phone}`,
    value: participant.id,
  })),
)

const load = async (): Promise<void> => {
  error.value = ''
  if (!props.pilgrimageId) {
    participants.value = []
    return
  }
  loading.value = true
  try {
    const result = await adminRepos.participants.listPage(props.pilgrimageId, {
      page: 1,
      perPage: 500,
      sort: 'last_name',
    })
    if (!result.ok) {
      participants.value = []
      error.value = result.error.message || t('common.error')
      return
    }
    participants.value = result.data.items
  } finally {
    loading.value = false
  }
}

watch(() => props.pilgrimageId, load, { immediate: true })

const onChange = (value: string | null): void => {
  emit('update:modelValue', value)
  emit('picked', participants.value.find((participant) => participant.id === value) ?? null)
}
</script>

<template>
  <q-select
    :model-value="modelValue"
    :options="options"
    :label="label ?? t('groups.leaderName')"
    :loading="loading"
    :error="Boolean(error)"
    :error-message="error"
    emit-value
    map-options
    clearable
    use-input
    input-debounce="300"
    :input-value="search"
    outlined
    stack-label
    data-testid="group-leader-select"
    @update:model-value="onChange"
    @update:input-value="search = String($event ?? '')"
  >
    <template #no-option>
      <q-item>
        <q-item-section class="text-grey-7">
          {{ loading ? t('common.loading') : t('common.empty') }}
        </q-item-section>
      </q-item>
    </template>
  </q-select>
</template>
