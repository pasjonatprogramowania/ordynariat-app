<script setup lang="ts">
/** Wynik narzędzi na urządzeniu w dymku: punkty w pobliżu, dzień planu i przycisk do strony (ADR-0077). */
import { computed } from 'vue'
import type { ToolCallPart } from 'vue-llm'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { OPEN_PAGE_PATHS } from './localTools'
import { FIND_NEARBY_POINTS_TOOL, OPEN_PAGE_TOOL, TODAY_PLAN_TOOL } from './deviceToolNames'

const props = defineProps<{ part: ToolCallPart }>()
const { t } = useI18n()
const router = useRouter()

type Fields = Record<string, unknown>
// Wynik istnieje tylko w bieżącej rozmowie; zapisana historia go nie zawiera (storage.ts), więc każde pole czytamy z kontrolą typu (AGENTS §8.2).
const asFields = (value: unknown): Fields | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : null
const str = (value: unknown): string => (typeof value === 'string' ? value : '')
const num = (value: unknown): number | null => (typeof value === 'number' ? value : null)

const fields = computed<Fields>(() => asFields(props.part.result) ?? {})
const error = computed(() => {
  if (typeof fields.value.error === 'string') return fields.value.error
  return props.part.state === 'error' ? t('assistant.device.failed') : null
})
const pending = computed(() => error.value === null && props.part.state !== 'result')

const distance = (meters: number): string =>
  meters < 1000
    ? t('assistant.device.distanceMeters', { value: meters })
    : t('assistant.device.distanceKm', { value: (meters / 1000).toFixed(1).replace('.', ',') })

const nearby = computed(() =>
  (Array.isArray(fields.value.points) ? fields.value.points : []).flatMap((item) => {
    const row = asFields(item)
    const name = str(row?.name)
    const meters = num(row?.distanceM)
    return name && meters !== null ? [{ name, category: str(row?.category), meters }] : []
  }),
)

const plan = computed(() => {
  const day = asFields(fields.value.day)
  const dayNumber = num(day?.dayNumber)
  if (!day || dayNumber === null) return null
  const event = asFields(fields.value.nextEvent)
  return {
    dayNumber,
    title: str(day.title),
    route: str(day.route),
    next: event ? { title: str(event.title), time: str(event.time), place: str(event.place) } : null,
  }
})

const target = computed(() =>
  OPEN_PAGE_PATHS.includes(str(fields.value.path)) ? str(fields.value.path) : null,
)
const openPage = (): void => {
  if (target.value) void router.push(target.value)
}
</script>

<template>
  <div class="assistant-device" data-testid="assistant-tool-device">
    <p v-if="pending" class="assistant-device__status" role="status">
      {{ t('assistant.device.searching') }}
    </p>
    <p v-else-if="error" class="assistant-device__status" role="status">{{ error }}</p>

    <template v-else-if="part.toolName === FIND_NEARBY_POINTS_TOOL">
      <p class="assistant-device__title">{{ t('assistant.device.nearbyTitle') }}</p>
      <ul v-if="nearby.length" class="assistant-device__list">
        <li v-for="(item, index) in nearby" :key="`${item.name}-${index}`" class="assistant-device__row">
          <span class="assistant-device__name">{{ item.name }}</span>
          <span class="assistant-device__meta">{{ item.category }} · {{ distance(item.meters) }}</span>
        </li>
      </ul>
      <p v-else class="assistant-device__status" role="status">{{ t('assistant.device.nearbyEmpty') }}</p>
    </template>

    <template v-else-if="part.toolName === TODAY_PLAN_TOOL">
      <p v-if="!plan" class="assistant-device__status" role="status">{{ t('assistant.device.failed') }}</p>
      <template v-else>
        <p class="assistant-device__title">{{ t('assistant.device.dayLabel', { day: plan.dayNumber }) }}</p>
        <p v-if="plan.title" class="assistant-device__meta">{{ plan.title }}</p>
        <p v-if="plan.route" class="assistant-device__meta" data-testid="assistant-day-route">
          {{ t('assistant.device.dayRoute', { route: plan.route }) }}
        </p>
        <template v-if="plan.next">
          <p class="assistant-device__name">
            {{ t('assistant.device.nextEvent', { title: plan.next.title, time: plan.next.time }) }}
          </p>
          <p v-if="plan.next.place" class="assistant-device__meta">{{ plan.next.place }}</p>
        </template>
        <p v-else class="assistant-device__status" role="status">{{ t('assistant.device.noNextEvent') }}</p>
      </template>
    </template>

    <button
      v-else-if="part.toolName === OPEN_PAGE_TOOL && target"
      type="button"
      class="assistant-device__button"
      @click="openPage"
    >
      {{ t('assistant.device.openPage') }}
    </button>
    <p v-else-if="part.toolName === OPEN_PAGE_TOOL" class="assistant-device__status" role="status">
      {{ t('assistant.device.failed') }}
    </p>
  </div>
</template>

<style scoped>
.assistant-device {
  margin: 8px 0;
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--q-chat-chip-bg);
}
.assistant-device__status,
.assistant-device__title,
.assistant-device__meta {
  margin: 0;
  font-size: var(--fs-xs);
  color: var(--q-chat-meta);
}
.assistant-device__title {
  font-weight: 600;
}
.assistant-device__name {
  margin: 0;
  font-weight: 600;
}
.assistant-device__list {
  margin: 6px 0 0;
  padding: 0;
  list-style: none;
}
.assistant-device__row {
  display: flex;
  flex-direction: column;
  min-height: 44px;
  padding: 6px 0;
}
.assistant-device__row + .assistant-device__row {
  border-top: 1px solid var(--q-chat-poll-track);
}
.assistant-device__button {
  width: 100%;
  min-height: 44px;
  margin-top: 6px;
  padding: 0 16px;
  border: 0;
  border-radius: 12px;
  background: var(--q-chat-bubble-out);
  color: var(--q-chat-bubble-out-text);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}
.assistant-device__button:focus-visible {
  outline: 2px solid var(--q-primary);
  outline-offset: 2px;
}
</style>
