<script setup lang="ts">
/**
 * Ręczne dopisywanie osób z pielgrzymki do grupy pokoju (ADR-0053).
 * Kandydaci to katalog RODO czatu (osoby z kontem); osoby już w grupie
 * są odfiltrowane. Zapis idzie przez endpoint czatu, więc admin
 * i opiekun swojej grupy mają tę samą ścieżkę.
 */
import type { ChatDirectoryEntry } from '@ordynariat/shared'
import { QBtn, QCard, QCardActions, QCardSection, QCheckbox, QDialog, QIcon, QInput } from 'quasar'
import { computed, ref, watch } from 'vue'
import { useChatText } from './useChatText.js'

const props = withDefaults(
  defineProps<{
    modelValue: boolean
    candidates?: ChatDirectoryEntry[]
    /** userId osób, które już są w grupie pokoju. */
    memberIds?: string[]
    saving?: boolean
  }>(),
  { candidates: () => [], memberIds: () => [], saving: false },
)

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'save', userIds: string[]): void
}>()

const { t } = useChatText()
const search = ref('')
const selected = ref<string[]>([])

watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      search.value = ''
      selected.value = []
    }
  },
)

const available = computed(() => {
  const members = new Set(props.memberIds)
  const query = search.value.trim().toLowerCase()
  return props.candidates
    .filter((entry) => !members.has(entry.userId))
    .filter((entry) => {
      if (!query) return true
      const haystack = `${entry.displayName} ${entry.roleLabel} ${entry.groupName || ''}`.toLowerCase()
      return haystack.includes(query)
    })
})

const toggle = (userId: string, value: boolean): void => {
  selected.value = value ? [...selected.value, userId] : selected.value.filter((id) => id !== userId)
}

const close = (): void => emit('update:modelValue', false)

const save = (): void => {
  if (!selected.value.length) return
  emit('save', [...selected.value])
}
</script>

<template>
  <QDialog :model-value="modelValue" @update:model-value="(v) => emit('update:modelValue', Boolean(v))">
    <QCard class="chat-group-members-dialog" data-testid="chat-group-members-dialog">
      <QCardSection class="q-pb-xs">
        <div class="text-subtitle1 text-weight-bold">
          {{ t('chat.groupMembers.title', 'Dodaj osoby do grupy') }}
        </div>
        <div class="text-caption chat-muted-text">
          {{
            t(
              'chat.groupMembers.hint',
              'Wybierz osoby z pielgrzymki — dopisanie do grupy daje im dostęp do tego czatu.',
            )
          }}
        </div>
      </QCardSection>
      <QCardSection class="q-gutter-sm">
        <QInput
          v-model="search"
          outlined
          dense
          clearable
          :label="t('chat.groupMembers.search', 'Szukaj osoby')"
          input-style="font-size:max(16px, var(--fs-md));"
          data-testid="chat-group-members-search"
        >
          <template #prepend><QIcon name="mdi-magnify" /></template>
        </QInput>
        <div class="column chat-group-members-list">
          <QCheckbox
            v-for="person in available"
            :key="person.userId"
            :model-value="selected.includes(person.userId)"
            :label="`${person.displayName} · ${person.roleLabel}${person.groupName ? ` · ${person.groupName}` : ''}`"
            style="min-height: 44px"
            :data-testid="`chat-group-member-${person.userId}`"
            @update:model-value="(v) => toggle(person.userId, Boolean(v))"
          />
          <div v-if="!available.length" class="text-caption chat-muted-text q-pa-sm">
            {{ t('chat.groupMembers.empty', 'Brak osób do dodania — wszyscy są już w tej grupie.') }}
          </div>
        </div>
      </QCardSection>
      <QCardActions align="right">
        <QBtn flat no-caps :label="t('common.cancel', 'Anuluj')" @click="close" />
        <QBtn
          color="primary"
          unelevated
          no-caps
          rounded
          :label="t('chat.groupMembers.add', 'Dodaj') + (selected.length ? ` (${selected.length})` : '')"
          :disable="!selected.length"
          :loading="saving"
          data-testid="chat-group-members-add"
          @click="save"
        />
      </QCardActions>
    </QCard>
  </QDialog>
</template>

<style scoped>
.chat-group-members-dialog {
  width: min(94vw, 460px);
}

.chat-group-members-list {
  max-height: 46vh;
  overflow-y: auto;
}
</style>
