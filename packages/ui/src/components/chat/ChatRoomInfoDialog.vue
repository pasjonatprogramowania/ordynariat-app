<script setup lang="ts">
import type { ChatDirectoryEntry, ChatPin, ChatRoom } from '@ordynariat/shared'
import {
  QBtn,
  QCard,
  QCardActions,
  QCardSection,
  QDialog,
  QIcon,
  QInput,
  QItem,
  QItemLabel,
  QItemSection,
  QList,
  QSeparator,
  QToggle,
} from 'quasar'
import { computed, ref } from 'vue'
import { downloadPinIcs, getRoomDisplayName, isPinActive, roomInitials } from '../../utils/chat.js'
import { useChatText } from './useChatText.js'

const props = withDefaults(
  defineProps<{
    modelValue: boolean
    room?: ChatRoom | null
    currentUserId: string
    muted?: boolean
    isStaff?: boolean
    pins?: ChatPin[]
    directoryItems?: ChatDirectoryEntry[]
    roomName?: string
  }>(),
  {
    room: null,
    muted: false,
    isStaff: false,
    pins: () => [],
    directoryItems: () => [],
    roomName: '',
  },
)

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'toggleMute', muted: boolean): void
  (e: 'unpin', pinId: string): void
  (e: 'jumpToMessage', messageId: string): void
  (e: 'openMapPoint', mapPointId: string): void
  (e: 'shareHistory', recipientName?: string): void
  (e: 'openAnnouncement'): void
  (e: 'startDirect', userId: string): void
}>()

const { t } = useChatText()
const shareRecipient = ref('')
const showShareInput = ref(false)

const displayName = computed(
  () =>
    props.roomName ||
    (props.room ? getRoomDisplayName(props.room, props.currentUserId) : t('chat.title', 'Czat')),
)

const roomTypeLabel = computed(() => {
  if (props.room?.roomType === 'direct') return t('chat.type.direct', 'Rozmowa 1-na-1')
  if (props.room?.roomType === 'pilgrimage') return t('chat.type.pilgrimage', 'Kanał pielgrzymki')
  return t('chat.type.group', 'Grupa pielgrzymkowa')
})

const activePins = computed(() => props.pins.filter((p) => isPinActive(p)))

const members = computed(() => {
  if (!props.room) return props.directoryItems
  if (props.room.roomType === 'direct') {
    const ids = new Set(props.room.dmParticipants)
    return props.directoryItems.filter((e) => ids.has(e.userId))
  }
  if (props.room.roomType === 'group' && props.room.group) {
    return props.directoryItems.filter((e) => e.groupId === props.room?.group || e.isStaff)
  }
  return props.directoryItems
})

const memberGroups = computed(() => {
  const groups = new Map<string, typeof members.value>()
  for (const member of members.value) {
    const label = member.isStaff ? member.roleLabel || 'Organizator' : 'Uczestnicy'
    const list = groups.get(label) ?? []
    list.push(member)
    groups.set(label, list)
  }
  const rank = (label: string): number => {
    if (label === 'Organizator') return 0
    if (label.startsWith('Opiekun')) return 1
    if (label === 'Uczestnicy') return 99
    return 50
  }
  return [...groups.entries()]
    .sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0], 'pl'))
    .map(([label, entries]) => ({
      label,
      entries: [...entries].sort((a, b) => a.displayName.localeCompare(b.displayName, 'pl')),
    }))
})

const canUnpin = (pin: ChatPin) => props.isStaff || pin.author === props.currentUserId

const submitShareHistory = () => {
  const name = shareRecipient.value.trim()
  emit('shareHistory', name || undefined)
  shareRecipient.value = ''
  showShareInput.value = false
}

const pickMemberForDirect = (userId: string) => {
  emit('startDirect', userId)
  emit('update:modelValue', false)
}
</script>

<template>
  <QDialog :model-value="modelValue" @update:model-value="(v) => emit('update:modelValue', Boolean(v))">
    <QCard style="min-width: 320px; max-width: 94vw; width: 440px; border-radius: 16px">
      <QCardSection class="row items-center q-gutter-x-sm q-pb-sm">
        <div class="chat-room-avatar chat-room-avatar--small">
          {{ roomInitials(displayName) }}
        </div>
        <div class="col" style="min-width: 0">
          <div class="text-subtitle1 text-weight-bold ellipsis">{{ displayName }}</div>
          <div class="text-caption chat-muted-text">{{ roomTypeLabel }}</div>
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

      <QSeparator />

      <QCardSection class="scroll q-gutter-y-md" style="max-height: 62vh">
        <div v-if="room?.description" class="text-body2">
          {{ room.description }}
        </div>

        <div class="row items-center justify-between q-py-xs">
          <div class="row items-center q-gutter-x-sm">
            <QIcon :name="muted ? 'mdi-bell-off-outline' : 'mdi-bell-ring-outline'" size="20px" />
            <span class="text-body2">{{ t('chat.info.mute', 'Wycisz powiadomienia') }}</span>
          </div>
          <QToggle
            :model-value="muted"
            data-testid="chat-mute-toggle"
            :aria-label="t('chat.info.mute', 'Wycisz powiadomienia')"
            @update:model-value="(v) => emit('toggleMute', Boolean(v))"
          />
        </div>

        <div v-if="isStaff" class="column q-gutter-xs">
          <div class="text-caption text-weight-bold chat-muted-text">
            {{ t('chat.info.staffActions', 'Narzędzia opiekuna / sztabu') }}
          </div>
          <div class="row q-gutter-xs">
            <QBtn
              outline
              no-caps
              rounded
              icon="mdi-bullhorn-outline"
              :label="t('chat.pin.newAnnouncement', 'Dodaj ogłoszenie')"
              style="min-height: 44px"
              @click="
                () => {
                  emit('openAnnouncement')
                  emit('update:modelValue', false)
                }
              "
            />
            <QBtn
              outline
              no-caps
              rounded
              icon="mdi-history"
              data-testid="chat-share-history-toggle"
              :label="t('chat.info.shareHistory', 'Udostępnij historię')"
              style="min-height: 44px"
              @click="showShareInput = !showShareInput"
            />
          </div>
          <div v-if="showShareInput" class="row items-center q-gutter-xs q-pt-xs">
            <QInput
              v-model="shareRecipient"
              dense
              outlined
              rounded
              class="col"
              :placeholder="t('chat.info.shareRecipientPlaceholder', 'Dla kogo (opcjonalnie)…')"
              input-style="font-size:16px;"
            />
            <QBtn
              color="primary"
              unelevated
              rounded
              no-caps
              data-testid="chat-share-history-confirm"
              :label="t('chat.info.shareConfirm', 'Wyślij')"
              style="min-height: 44px"
              @click="submitShareHistory"
            />
          </div>
        </div>

        <div v-if="activePins.length" class="column q-gutter-xs">
          <div class="text-caption text-weight-bold chat-muted-text">
            {{ t('chat.info.pinsTitle', 'Przypięte i ogłoszenia') }} ({{ activePins.length }})
          </div>
          <div v-for="pin in activePins" :key="pin.id" class="chat-info-pin-card">
            <div class="row items-center justify-between">
              <span class="text-weight-medium text-body2">{{ pin.title || pin.kind }}</span>
              <QBtn
                v-if="canUnpin(pin)"
                flat
                round
                dense
                icon="mdi-pin-off"
                :aria-label="t('chat.pin.unpin', 'Odepnij')"
                style="min-width: 36px; min-height: 36px"
                @click="emit('unpin', pin.id)"
              />
            </div>
            <div class="text-caption q-mt-xs">{{ pin.body }}</div>
            <div class="row q-gutter-xs q-mt-xs">
              <QBtn
                v-if="pin.message"
                flat
                dense
                no-caps
                size="sm"
                icon="mdi-arrow-right"
                :label="t('chat.pin.jump', 'Zobacz w czacie')"
                @click="
                  () => {
                    emit('jumpToMessage', pin.message!)
                    emit('update:modelValue', false)
                  }
                "
              />
              <QBtn
                v-if="pin.mapPoint"
                flat
                dense
                no-caps
                size="sm"
                icon="mdi-map-marker-outline"
                :label="t('chat.pin.openMap', 'Pokaż na mapie')"
                @click="
                  () => {
                    emit('openMapPoint', pin.mapPoint!)
                    emit('update:modelValue', false)
                  }
                "
              />
              <QBtn
                v-if="pin.kind === 'reminder' || pin.eventAt"
                flat
                dense
                no-caps
                size="sm"
                icon="mdi-calendar-plus"
                label=".ics"
                @click="downloadPinIcs(pin, displayName)"
              />
            </div>
          </div>
        </div>

        <div v-if="members.length" class="column q-gutter-xs">
          <div class="text-caption text-weight-bold chat-muted-text">
            {{ t('chat.info.members', 'Uczestnicy i opiekunowie') }} ({{ members.length }})
          </div>
          <QList separator>
            <template v-for="group in memberGroups" :key="group.label">
              <div class="text-caption text-weight-bold chat-muted-text q-mt-sm q-px-sm">
                {{ group.label }} ({{ group.entries.length }})
              </div>
              <QItem v-for="entry in group.entries" :key="entry.userId" class="q-px-none">
                <QItemSection avatar>
                  <div class="chat-room-avatar chat-room-avatar--small">
                    {{ roomInitials(entry.displayName) }}
                  </div>
                </QItemSection>
                <QItemSection>
                  <QItemLabel class="text-weight-medium">{{ entry.displayName }}</QItemLabel>
                  <QItemLabel caption>
                    {{ entry.roleLabel }}
                    <template v-if="entry.groupName"> · {{ entry.groupName }}</template>
                  </QItemLabel>
                </QItemSection>
                <QItemSection v-if="entry.userId !== currentUserId" side>
                  <QBtn
                    flat
                    round
                    dense
                    icon="mdi-chat-outline"
                    :data-testid="`chat-info-dm-${entry.userId}`"
                    :aria-label="t('chat.direct.startWith', 'Napisz 1-na-1')"
                    style="min-width: 44px; min-height: 44px"
                    @click="pickMemberForDirect(entry.userId)"
                  />
                </QItemSection>
              </QItem>
            </template>
          </QList>
        </div>
      </QCardSection>

      <QCardActions align="right">
        <QBtn
          flat
          no-caps
          :label="t('common.close', 'Zamknij')"
          style="min-height: 44px"
          @click="emit('update:modelValue', false)"
        />
      </QCardActions>
    </QCard>
  </QDialog>
</template>
