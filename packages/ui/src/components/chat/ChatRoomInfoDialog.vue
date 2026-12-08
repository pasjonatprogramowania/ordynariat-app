<script setup lang="ts">
import type { ChatDirectoryEntry, ChatPin, ChatRoom } from '@ordynariat/shared'
import {
  QBtn,
  QCard,
  QCardActions,
  QCardSection,
  QDialog,
  QIcon,
  QItem,
  QItemLabel,
  QItemSection,
  QList,
  QSeparator,
  QToggle,
} from 'quasar'
import { computed } from 'vue'
import {
  downloadPinIcs,
  getDirectPeerId,
  getRoomDisplayName,
  isPinActive,
  roomInitials,
} from '../../utils/chat.js'
import UserAvatar from '../UserAvatar.vue'
import { useChatText } from './useChatText.js'

const props = withDefaults(
  defineProps<{
    modelValue: boolean
    room?: ChatRoom | null
    currentUserId: string
    muted?: boolean
    isStaff?: boolean
    /** Admin może ręcznie dopisywać osoby do grupy pokoju (ADR-0042: opiekun read-only). */
    canManageGroup?: boolean
    pins?: ChatPin[]
    directoryItems?: ChatDirectoryEntry[]
    messageAuthors?: Array<{ userId: string; displayName: string }>
    roomName?: string
  }>(),
  {
    room: null,
    muted: false,
    isStaff: false,
    canManageGroup: false,
    pins: () => [],
    directoryItems: () => [],
    messageAuthors: () => [],
    roomName: '',
  },
)

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'toggleMute', muted: boolean): void
  (e: 'unpin', pinId: string): void
  (e: 'jumpToMessage', messageId: string): void
  (e: 'openMapPoint', mapPointId: string): void
  (e: 'startDirect', userId: string): void
  (e: 'manageGroup'): void
  (e: 'managePins'): void
  (e: 'openPrefs'): void
}>()

const { t } = useChatText()

const displayName = computed(
  () =>
    props.roomName ||
    (props.room ? getRoomDisplayName(props.room, props.currentUserId) : t('chat.title', 'Czat')),
)

/** Uid rozmówcy w DM: awatar w nagłówku zamiast inicjałów (issue #370). */
const dmPeerId = computed(() => getDirectPeerId(props.room, props.currentUserId))

const roomTypeLabel = computed(() => {
  if (props.room?.roomType === 'direct') return t('chat.type.direct', 'Rozmowa 1-na-1')
  if (props.room?.roomType === 'pilgrimage') return t('chat.type.pilgrimage', 'Kanał pielgrzymki')
  return t('chat.type.group', 'Grupa pielgrzymkowa')
})

const activePins = computed(() => props.pins.filter((p) => isPinActive(p)))

const members = computed(() => {
  const base = (() => {
    if (!props.room) return [...props.directoryItems]
    if (props.room.roomType === 'direct') {
      const ids = new Set(props.room.dmParticipants)
      return props.directoryItems.filter((e) => ids.has(e.userId))
    }
    if (props.room.roomType === 'group' && props.room.group) {
      return props.directoryItems.filter((e) => e.groupId === props.room?.group || e.isStaff)
    }
    return [...props.directoryItems]
  })()
  const seen = new Set(base.map((entry) => entry.userId))
  for (const author of props.messageAuthors) {
    if (!author.userId || seen.has(author.userId)) continue
    seen.add(author.userId)
    base.push({
      userId: author.userId,
      displayName: author.displayName,
      roleLabel: 'Uczestnik',
      isStaff: false,
    } as ChatDirectoryEntry)
  }
  return base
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

const pickMemberForDirect = (userId: string) => {
  emit('startDirect', userId)
  emit('update:modelValue', false)
}

const manageGroup = () => {
  emit('manageGroup')
  emit('update:modelValue', false)
}
</script>

<template>
  <QDialog :model-value="modelValue" @update:model-value="(v) => emit('update:modelValue', Boolean(v))">
    <QCard style="min-width: 320px; max-width: 94vw; width: 440px; border-radius: 16px">
      <QCardSection class="row items-center q-gutter-x-sm q-pb-sm">
        <UserAvatar
          v-if="dmPeerId"
          data-testid="chat-info-avatar"
          :uid="dmPeerId"
          :name="displayName"
          size="38px"
          decorative
        />
        <div v-else class="chat-room-avatar chat-room-avatar--small">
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

        <div class="row wrap q-gutter-xs">
          <QBtn
            flat
            no-caps
            color="primary"
            icon="mdi-folder-outline"
            label="Folder i kolor czatu"
            data-testid="chat-info-prefs-btn"
            style="min-height: 44px"
            @click="
              () => {
                emit('openPrefs')
                emit('update:modelValue', false)
              }
            "
          />
          <QBtn
            flat
            no-caps
            color="primary"
            icon="mdi-pin"
            label="Zarządzaj przypiętymi"
            data-testid="chat-info-pins-btn"
            style="min-height: 44px"
            @click="
              () => {
                emit('managePins')
                emit('update:modelValue', false)
              }
            "
          />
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
                  <UserAvatar :uid="entry.userId" :name="entry.displayName" size="38px" decorative />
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

        <div v-if="canManageGroup && room?.group">
          <QBtn
            flat
            no-caps
            icon="mdi-account-plus"
            :label="t('chat.info.manageGroup', 'Dodaj osoby do grupy')"
            data-testid="chat-manage-group"
            style="min-height: 44px"
            @click="manageGroup"
          />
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
