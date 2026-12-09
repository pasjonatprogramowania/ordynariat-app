<script setup lang="ts">
import type { ChatPin } from '@ordynariat/shared'
import { QBtn } from 'quasar'
import { computed, ref, watch } from 'vue'
import { downloadPinIcs, isPinActive, parseChatDate } from '../../utils/chat.js'
import { useChatText } from './useChatText.js'

const props = withDefaults(
  defineProps<{
    pins: ChatPin[]
    roomName?: string
    canUnpin?: (pin: ChatPin) => boolean
  }>(),
  {
    roomName: '',
    canUnpin: () => false,
  },
)

const emit = defineEmits<{
  (e: 'jumpToMessage', messageId: string): void
  (e: 'openMapPoint', mapPointId: string): void
  (e: 'unpin', pinId: string): void
  (e: 'dismiss', pinId: string): void
  (e: 'manage'): void
}>()

const { t } = useChatText()
const index = ref(0)
const expanded = ref(false)

const activePins = computed(() => props.pins.filter((p) => isPinActive(p)))

watch(
  () => activePins.value.length,
  (len) => {
    if (index.value >= len) index.value = 0
  },
)

const current = computed(() => activePins.value[index.value] ?? activePins.value[0])

const kindIcon = computed(() => {
  const k = current.value?.kind
  if (k === 'announcement') return 'mdi-bullhorn-outline'
  if (k === 'reminder') return 'mdi-bell-ring-outline'
  return 'mdi-pin'
})

const kindLabel = computed(() => {
  const k = current.value?.kind
  if (k === 'announcement') return t('chat.pin.kindAnnouncement', 'Ogłoszenie')
  if (k === 'reminder') return t('chat.pin.kindReminder', 'Przypomnienie')
  return t('chat.pin.kindPin', 'Przypięcie')
})

const cycleNext = () => {
  if (activePins.value.length <= 1) return
  index.value = (index.value + 1) % activePins.value.length
  expanded.value = false
}

const needsExpand = computed(() => {
  const b = current.value?.body || ''
  return b.length > 72 || Boolean(current.value?.mapPoint || current.value?.eventAt)
})

const formatDateLabel = (iso?: string) => {
  const d = parseChatDate(iso)
  if (!d) return ''
  return d.toLocaleString('pl-PL', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}
</script>

<template>
  <div v-if="current" class="chat-pin-banner" data-testid="chat-pin-banner">
    <div class="row items-start no-wrap q-gutter-x-sm">
      <QBtn
        flat
        round
        :icon="kindIcon"
        :aria-label="kindLabel"
        class="chat-pin-icon-btn"
        style="min-width: 44px; min-height: 44px"
        @click="current.message ? emit('jumpToMessage', current.message) : cycleNext()"
      />
      <div class="col" style="min-width: 0">
        <div class="row items-center no-wrap q-gutter-x-xs">
          <span class="chat-pin-title text-weight-bold ellipsis">
            {{ current.title || kindLabel }}
          </span>
          <span v-if="activePins.length > 1" class="chat-pin-counter">
            {{ index + 1 }}/{{ activePins.length }}
          </span>
        </div>

        <div
          class="chat-pin-body"
          :class="{ 'chat-pin-body--clamped': !expanded }"
          data-testid="chat-pin-body"
        >
          {{ current.body }}
        </div>

        <div v-if="expanded" class="row items-center wrap q-gutter-xs q-mt-xs">
          <span class="text-caption chat-pin-meta">
            {{ current.authorName }}
            <template v-if="current.expiresAt">
              · {{ t('chat.pin.expiresAt', 'Wygasa') }}: {{ formatDateLabel(current.expiresAt) }}
            </template>
          </span>
          <QBtn
            v-if="current.message"
            flat
            dense
            no-caps
            size="sm"
            icon="mdi-arrow-right"
            :label="t('chat.pin.jump', 'Zobacz w czacie')"
            @click="emit('jumpToMessage', current.message)"
          />
          <QBtn
            v-if="current.mapPoint"
            flat
            dense
            no-caps
            size="sm"
            icon="mdi-map-marker-outline"
            :label="t('chat.pin.openMap', 'Pokaż na mapie')"
            @click="emit('openMapPoint', current.mapPoint)"
          />
          <QBtn
            v-if="current.kind === 'reminder' || current.eventAt"
            flat
            dense
            no-caps
            size="sm"
            icon="mdi-calendar-plus"
            :label="t('chat.pin.downloadIcs', 'Dodaj do kalendarza (.ics)')"
            @click="downloadPinIcs(current, roomName)"
          />
        </div>

        <div class="row items-center q-gutter-xs q-mt-xs">
          <button
            v-if="needsExpand"
            type="button"
            class="chat-pin-link-btn"
            data-testid="chat-pin-expand"
            @click="expanded = !expanded"
          >
            {{ expanded ? t('chat.pin.less', 'Zwiń') : t('chat.pin.more', 'Czytaj więcej') }}
          </button>
          <button
            v-if="activePins.length > 1"
            type="button"
            class="chat-pin-link-btn"
            data-testid="chat-pin-next"
            @click="cycleNext"
          >
            {{ t('chat.pin.next', 'Następne') }}
          </button>
        </div>
      </div>

      <QBtn
        flat
        round
        icon="mdi-close"
        data-testid="chat-pin-dismiss"
        :aria-label="t('chat.pin.dismiss', 'Nie pokazuj ponownie')"
        style="min-width: 44px; min-height: 44px"
        @click="emit('dismiss', current.id)"
      />

      <QBtn
        v-if="canUnpin(current)"
        flat
        round
        icon="mdi-pin-off"
        data-testid="chat-pin-unpin"
        :aria-label="t('chat.pin.unpin', 'Odepnij')"
        style="min-width: 44px; min-height: 44px"
        @click="emit('unpin', current.id)"
      />

      <QBtn
        flat
        round
        icon="mdi-cog-outline"
        data-testid="chat-pins-manage-btn"
        :aria-label="t('chat.pin.manage', 'Zarządzaj przypiętymi')"
        style="min-width: 44px; min-height: 44px"
        @click="emit('manage')"
      />
    </div>
  </div>
</template>

<style scoped>
.chat-pin-banner {
  flex-shrink: 0;
  background: var(--q-chat-bar);
  border-bottom: 1px solid var(--q-border);
  padding: 6px 10px;
}

.chat-pin-icon-btn {
  color: var(--q-chat-author);
}

/* Jednowierszowy baner: waga zamiast 1,5× body (wyjątek, audyt #414). */
.chat-pin-title {
  font-size: var(--fs-sm);
  font-weight: 600;
  color: var(--q-chat-author);
}

.chat-pin-counter {
  font-size: var(--fs-xs);
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--q-chat-chip-bg);
  color: var(--q-text);
}

.chat-pin-body {
  font-size: var(--fs-sm);
  line-height: 1.35;
  white-space: pre-wrap;
  word-break: break-word;
}

.chat-pin-body--clamped {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.chat-pin-meta {
  color: var(--q-chat-meta);
}

.chat-pin-link-btn {
  border: 0;
  background: transparent;
  padding: 2px 4px;
  min-height: 44px;
  font-size: var(--fs-xs);
  font-weight: 600;
  color: var(--q-chat-author);
  cursor: pointer;
}
</style>
