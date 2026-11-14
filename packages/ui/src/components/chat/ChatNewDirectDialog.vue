<script setup lang="ts">
import type { ChatDirectoryEntry } from '@ordynariat/shared'
import {
  QAvatar,
  QBtn,
  QCard,
  QCardActions,
  QCardSection,
  QChip,
  QDialog,
  QIcon,
  QInput,
  QItem,
  QItemLabel,
  QItemSection,
  QList,
} from 'quasar'
import { computed, ref } from 'vue'
import { roomInitials } from '../../utils/chat.js'
import { useChatText } from './useChatText.js'

const props = withDefaults(
  defineProps<{
    modelValue: boolean
    items: ChatDirectoryEntry[]
    currentUserId: string
    loading?: boolean
  }>(),
  { loading: false },
)

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'select', userId: string): void
}>()

const { t } = useChatText()
const query = ref('')

const filtered = computed(() => {
  const q = query.value.trim().toLowerCase()
  return props.items.filter((entry) => {
    if (!entry.userId || entry.userId === props.currentUserId) return false
    if (!q) return true
    const hay = `${entry.displayName} ${entry.roleLabel} ${entry.groupName || ''}`.toLowerCase()
    return hay.includes(q)
  })
})

const pick = (userId: string) => {
  emit('select', userId)
  emit('update:modelValue', false)
}
</script>

<template>
  <QDialog :model-value="modelValue" @update:model-value="(v) => emit('update:modelValue', Boolean(v))">
    <QCard style="min-width: 320px; max-width: 94vw; width: 420px; border-radius: 16px">
      <QCardSection class="row items-center q-pb-xs">
        <div class="text-subtitle1 text-weight-bold col">
          {{ t('chat.direct.newTitle', 'Nowa rozmowa 1-na-1') }}
        </div>
        <QBtn
          flat
          round
          icon="mdi-close"
          :aria-label="t('common.close', 'Zamknij')"
          style="min-width: 44px; min-height: 44px"
          @click="emit('update:modelValue', false)"
        />
      </QCardSection>

      <QCardSection class="q-pt-none q-pb-sm">
        <QInput
          v-model="query"
          dense
          outlined
          rounded
          :placeholder="t('chat.direct.search', 'Szukaj uczestnika lub opiekuna…')"
          input-style="font-size:16px;"
          data-testid="chat-directory-search"
        >
          <template #prepend>
            <QIcon name="mdi-magnify" />
          </template>
        </QInput>
        <div class="text-caption chat-muted-text q-mt-xs q-px-xs">
          {{ t('chat.direct.rodoNote', 'Widoczne wyłącznie imię, rola i grupa (bez danych kontaktowych).') }}
        </div>
      </QCardSection>

      <QCardSection class="q-pt-none scroll" style="max-height: 55vh">
        <div v-if="loading && !items.length" class="text-center q-pa-md text-caption">
          {{ t('common.loading', 'Ładowanie…') }}
        </div>
        <div v-else-if="!filtered.length" class="text-center q-pa-md text-body2">
          {{ t('chat.direct.empty', 'Brak dostępnych osób w tej pielgrzymce.') }}
        </div>
        <QList v-else separator>
          <QItem
            v-for="person in filtered"
            :key="person.userId"
            clickable
            style="min-height: 56px; border-radius: 12px"
            :data-testid="`chat-directory-${person.userId}`"
            @click="pick(person.userId)"
          >
            <QItemSection avatar>
              <QAvatar size="42px" class="chat-room-avatar">
                {{ roomInitials(person.displayName) }}
              </QAvatar>
            </QItemSection>
            <QItemSection>
              <QItemLabel class="text-weight-medium">{{ person.displayName }}</QItemLabel>
              <QItemLabel caption>
                {{ person.roleLabel }}
                <template v-if="person.groupName"> · {{ person.groupName }}</template>
              </QItemLabel>
            </QItemSection>
            <QItemSection v-if="person.isStaff" side>
              <QChip dense size="sm" color="primary" text-color="white">
                {{ t('chat.direct.staffBadge', 'Kadra') }}
              </QChip>
            </QItemSection>
          </QItem>
        </QList>
      </QCardSection>

      <QCardActions align="right">
        <QBtn flat no-caps :label="t('common.cancel', 'Anuluj')" @click="emit('update:modelValue', false)" />
      </QCardActions>
    </QCard>
  </QDialog>
</template>
