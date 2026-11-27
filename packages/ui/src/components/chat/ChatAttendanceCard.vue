<script setup lang="ts">
/**
 * Karta sprawdzania obecności w czacie (Z-24 / ADR-0054).
 * Wyświetlana na czacie jak ankieta, z jawnym statusem zalogowanego użytkownika,
 * podpisem „Obecny / Nieobecny / Oczekuje” przy każdej osobie oraz skanerem QR.
 */
import type { ChatAttendanceCheck } from '@ordynariat/shared'
import { QBtn, QIcon, QLinearProgress } from 'quasar'
import { computed, ref } from 'vue'
import { parseChatDate } from '../../utils/chat.js'
import ChatAttendanceQrDialog from './ChatAttendanceQrDialog.vue'
import ChatQrScannerDialog from './ChatQrScannerDialog.vue'

const props = withDefaults(
  defineProps<{ check?: ChatAttendanceCheck | null; currentUserId: string; isStaff?: boolean }>(),
  { check: null, isStaff: false },
)

const emit = defineEmits<{ (e: 'confirm', payload: { checkId: string; code: string }): void }>()

const scannerOpen = ref(false)
const qrOpen = ref(false)

const deadlineLabel = computed(() => {
  const d = props.check ? parseChatDate(props.check.deadline) : null
  if (!d) return ''
  return d.toLocaleString('pl-PL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
})

const presentCount = computed(() => props.check?.entries.filter((e) => e.status === 'present').length ?? 0)
const total = computed(() => props.check?.entries.length ?? 0)
const myEntry = computed(() => props.check?.entries.find((e) => e.user === props.currentUserId) ?? null)
const canConfirm = computed(
  () =>
    Boolean(props.check) &&
    props.check?.status === 'open' &&
    myEntry.value?.status === 'pending' &&
    (parseChatDate(props.check?.deadline ?? '')?.getTime() ?? 0) > Date.now(),
)

const myStatusMeta = computed(() => {
  if (!myEntry.value) return null
  if (myEntry.value.status === 'present') {
    return {
      cls: 'chat-attendance-status-banner--present',
      icon: 'mdi-check-circle',
      label: 'Obecny — potwierdzono obecność (w autobusie)',
    }
  }
  if (myEntry.value.status === 'pending' && canConfirm.value) {
    return {
      cls: 'chat-attendance-status-banner--pending',
      icon: 'mdi-clock-outline',
      label: 'Nie odhaczono jeszcze obecności',
    }
  }
  return {
    cls: 'chat-attendance-status-banner--absent',
    icon: 'mdi-close-circle-outline',
    label: 'Nieobecny — brak potwierdzenia obecności',
  }
})

const onScanned = (value: string): void => {
  const code = value.trim()
  if (!code || !props.check) return
  emit('confirm', { checkId: props.check.id, code })
}

const statusLabel = (status: string): string => {
  if (status === 'present') return 'Obecny'
  if (status === 'absent') return 'Nieobecny'
  return 'Oczekuje'
}
</script>

<template>
  <div v-if="check" class="chat-attendance-card" data-testid="chat-attendance-card">
    <div class="row items-center q-gutter-x-xs">
      <QIcon name="mdi-account-check-outline" size="18px" style="color: var(--q-text)" />
      <span class="text-weight-bold ellipsis">{{ check.title }}</span>
    </div>
    <div class="text-body2 chat-muted-text q-mt-xs">
      Obecni: {{ presentCount }}/{{ total }} · termin: {{ deadlineLabel }}
    </div>
    <QLinearProgress
      class="q-mt-xs"
      :value="total ? presentCount / total : 0"
      size="6px"
      color="primary"
      track-color="grey-7"
    />

    <div
      v-if="myStatusMeta"
      class="row items-center q-gutter-x-xs q-mt-sm chat-attendance-status-banner"
      :class="myStatusMeta.cls"
      data-testid="attendance-my-status"
    >
      <QIcon :name="myStatusMeta.icon" size="18px" />
      <span>{{ myStatusMeta.label }}</span>
    </div>

    <div class="q-mt-sm column q-gutter-y-xs">
      <div v-for="entry in check.entries" :key="entry.id" class="row items-center q-gutter-x-xs">
        <QIcon
          :name="
            entry.status === 'present'
              ? 'mdi-check-circle'
              : entry.status === 'absent'
                ? 'mdi-close-circle-outline'
                : 'mdi-clock-outline'
          "
          :color="entry.status === 'present' ? 'positive' : entry.status === 'absent' ? 'negative' : 'grey'"
          size="16px"
        />
        <span class="text-body2 ellipsis">{{ entry.userName }}</span>
        <span class="text-body2 chat-muted-text q-ml-auto" data-testid="attendance-entry-status">
          {{ statusLabel(entry.status) }}
        </span>
      </div>
    </div>
    <QBtn
      v-if="canConfirm"
      class="full-width q-mt-sm"
      color="primary"
      unelevated
      rounded
      no-caps
      icon="mdi-camera"
      label="Zaznacz obecność"
      data-testid="attendance-confirm-btn"
      style="min-height: 44px"
      @click.stop="scannerOpen = true"
    />
    <QBtn
      v-if="isStaff"
      class="full-width q-mt-sm"
      flat
      no-caps
      icon="mdi-qrcode"
      label="Kod QR do wydruku"
      data-testid="attendance-qr-btn"
      style="min-height: 44px"
      @click.stop="qrOpen = true"
    />
    <ChatAttendanceQrDialog v-model="qrOpen" :title="check.title" :token="check.qrToken || '.'" />
    <ChatQrScannerDialog v-model="scannerOpen" @scanned="onScanned" />
  </div>
</template>

<style scoped>
.chat-attendance-card {
  padding: 12px;
  border-radius: 12px;
  background: var(--q-chat-bar);
  border: 1px solid var(--q-border);
  min-width: 250px;
}
</style>
