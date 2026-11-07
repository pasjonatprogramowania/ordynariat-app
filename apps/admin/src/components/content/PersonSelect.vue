<script setup lang="ts">
/**
 * Wybór osoby z książki kontaktów aktywnej pielgrzymki.
 *
 * Emituje wybrany identyfikator (`update:modelValue`) oraz pełny rekord
 * (`picked`), żeby formularz mógł wypełnić pola autora bez drugiego żądania.
 * Lista osób jest danymi osobowymi - repozytorium nie korzysta z cache.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Person } from '@ordynariat/shared'
import { adminRepos } from '@/stores/adminSession'
import PersonFormDialog from './PersonFormDialog.vue'

const props = defineProps<{
  modelValue: string | null
  pilgrimageId: string
  label?: string
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: string | null): void
  (e: 'picked', person: Person | null): void
}>()

const { t } = useI18n()

const people = ref<Person[]>([])
const loading = ref(false)
const error = ref('')
const createOpen = ref(false)

const options = computed(() =>
  people.value.map((person) => ({
    label: person.role ? `${person.name} — ${person.role}` : person.name,
    value: person.id,
  })),
)

const load = async (): Promise<void> => {
  error.value = ''
  if (!props.pilgrimageId) {
    people.value = []
    return
  }
  loading.value = true
  try {
    const result = await adminRepos.people.list(props.pilgrimageId, { sort: 'sort_order,name' })
    if (!result.ok) {
      people.value = []
      error.value = result.error.message || t('common.error')
      return
    }
    people.value = result.data
  } finally {
    loading.value = false
  }
}

watch(() => props.pilgrimageId, load, { immediate: true })

const onChange = (value: string | null): void => {
  emit('update:modelValue', value)
  emit('picked', people.value.find((person) => person.id === value) ?? null)
}

/** Po zapisie nowej osoby odśwież listę (wybór zostaje przy użytkowniku). */
const onPersonSaved = async (): Promise<void> => {
  await load()
}
</script>

<template>
  <q-select
    :model-value="modelValue"
    :options="options"
    :label="label ?? t('people.title')"
    :loading="loading"
    :error="Boolean(error)"
    :error-message="error"
    emit-value
    map-options
    clearable
    outlined
    stack-label
    @update:model-value="onChange"
  >
    <template #no-option>
      <q-item>
        <q-item-section class="text-grey-7">
          {{ loading ? t('common.loading') : t('people.empty') }}
        </q-item-section>
      </q-item>
    </template>
    <template #after>
      <q-btn
        flat
        dense
        round
        icon="mdi-plus"
        :aria-label="t('people.create')"
        data-testid="person-add"
        style="min-width: 44px; min-height: 44px"
        @click="createOpen = true"
      />
    </template>
  </q-select>
  <PersonFormDialog
    v-model="createOpen"
    :pilgrimage-id="pilgrimageId"
    :person="null"
    @saved="onPersonSaved"
  />
</template>
