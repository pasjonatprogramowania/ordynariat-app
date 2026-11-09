<script setup lang="ts">
/**
 * Dopisywanie uczestników do grupy (C): szukajka + lista checkboxów
 * uczestników pielgrzymki (paginacja `listPage`, filtr jak w ParticipantsView)
 * ze wstępnie zaznaczonymi członkami grupy. Zapis dopina nowych
 * (`assignParticipants(..., groupId)`) i odpina odznaczonych (`null`).
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Notify } from 'quasar'
import { formatPhonePl } from '@ordynariat/shared'
import type { Participant } from '@ordynariat/shared'
import { adminRepos } from '@/stores/adminSession'
import { buildParticipantFilter } from '@/utils/participants'

const { t } = useI18n()

const props = defineProps<{
  modelValue: boolean
  pilgrimageId: string
  groupId: string
  groupName: string
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'saved'): void
}>()

const PER_PAGE = 50

const search = ref('')
const page = ref(1)
const items = ref<Participant[]>([])
const total = ref(0)
const loading = ref(false)
/** Członkowie grupy w chwili otwarcia (do diffu przy zapisie). */
const memberIds = ref<string[]>([])
/** Zaznaczenie - startuje od członków grupy, obejmuje też wiersze spoza strony. */
const selectedIds = ref<string[]>([])
const busy = ref(false)
const error = ref('')

const totalPages = computed(() => Math.max(1, Math.ceil(total.value / PER_PAGE)))

let searchTimer = 0

const loadPage = async (): Promise<void> => {
  loading.value = true
  try {
    const result = await adminRepos.participants.listPage(props.pilgrimageId, {
      page: page.value,
      perPage: PER_PAGE,
      sort: 'last_name',
      filter: buildParticipantFilter({ pilgrimageId: props.pilgrimageId, search: search.value }),
    })
    if (!result.ok) {
      error.value = result.error.message
      return
    }
    error.value = ''
    items.value = result.data.items
    total.value = result.data.totalItems
    page.value = result.data.page
  } finally {
    loading.value = false
  }
}

const reset = async (): Promise<void> => {
  search.value = ''
  page.value = 1
  error.value = ''
  selectedIds.value = []
  memberIds.value = []
  const members = await adminRepos.participants.listPage(props.pilgrimageId, {
    page: 1,
    perPage: 500,
    filter: `pilgrimage = "${props.pilgrimageId}" && group = "${props.groupId}"`,
  })
  if (members.ok) {
    memberIds.value = members.data.items.map((participant) => participant.id)
    selectedIds.value = [...memberIds.value]
  } else {
    error.value = members.error.message
  }
  await loadPage()
}

watch(
  () => props.modelValue,
  (open) => {
    if (open) void reset()
  },
)

watch(search, () => {
  window.clearTimeout(searchTimer)
  searchTimer = window.setTimeout(() => {
    page.value = 1
    void loadPage()
  }, 300)
})

const isSelected = (id: string): boolean => selectedIds.value.includes(id)

const toggle = (id: string, value: boolean): void => {
  selectedIds.value = value
    ? [...selectedIds.value, id]
    : selectedIds.value.filter((selected) => selected !== id)
}

const close = (): void => {
  if (!busy.value) emit('update:modelValue', false)
}

const save = async (): Promise<void> => {
  const selected = new Set(selectedIds.value)
  const members = new Set(memberIds.value)
  const added = [...selected].filter((id) => !members.has(id))
  const removed = [...members].filter((id) => !selected.has(id))
  if (added.length === 0 && removed.length === 0) {
    close()
    return
  }
  busy.value = true
  try {
    if (added.length > 0) {
      const result = await adminRepos.groups.assignParticipants(props.pilgrimageId, added, props.groupId)
      if (!result.ok) {
        error.value = result.error.message
        return
      }
    }
    if (removed.length > 0) {
      const result = await adminRepos.groups.assignParticipants(props.pilgrimageId, removed, null)
      if (!result.ok) {
        error.value = result.error.message
        return
      }
    }
    Notify.create({ type: 'positive', message: t('groups.saved') })
    emit('saved')
    close()
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <q-dialog :model-value="modelValue" persistent @update:model-value="close">
    <q-card class="admin-dialog-card" data-testid="admin-group-members">
      <q-card-section>
        <div class="text-h6">{{ t('participants.assignTitle') }} — {{ groupName }}</div>
        <div class="text-caption">
          {{ t('participants.assignSelected', { count: selectedIds.length }) }}
        </div>
      </q-card-section>
      <q-card-section class="admin-dialog-body admin-form">
        <q-banner v-if="error" dense class="bg-negative text-white">{{ error }}</q-banner>
        <q-input
          v-model="search"
          :label="t('participants.search')"
          outlined
          dense
          clearable
          data-testid="admin-group-members-search"
        >
          <template #prepend><q-icon name="mdi-magnify" /></template>
        </q-input>
        <q-list separator>
          <q-item v-for="participant in items" :key="participant.id">
            <q-item-section side>
              <q-checkbox
                :model-value="isSelected(participant.id)"
                style="min-width: 44px; min-height: 44px"
                :data-testid="`admin-group-member-${participant.id}`"
                @update:model-value="(value) => toggle(participant.id, Boolean(value))"
              />
            </q-item-section>
            <q-item-section>
              <q-item-label>{{ participant.firstName }} {{ participant.lastName }}</q-item-label>
              <q-item-label caption>{{ formatPhonePl(participant.phone) }}</q-item-label>
            </q-item-section>
          </q-item>
        </q-list>
        <div v-if="items.length === 0 && !loading" class="text-center text-grey-7 q-pa-md">
          {{ t('common.empty') }}
        </div>
        <div class="row justify-center q-mt-sm">
          <q-pagination
            v-model="page"
            :max="totalPages"
            :max-pages="5"
            direction-links
            @update:model-value="loadPage"
          />
        </div>
      </q-card-section>
      <q-card-actions class="admin-dialog-actions" align="right">
        <q-btn flat no-caps :label="t('common.cancel')" @click="close" />
        <q-btn
          color="primary"
          no-caps
          :label="t('common.confirm')"
          :loading="busy"
          data-testid="admin-group-members-save"
          @click="save"
        />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>
