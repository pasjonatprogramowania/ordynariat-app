<script setup lang="ts" generic="T extends ReorderItem">
/**
 * Lista z uchwytem do przeciągania i przyciskami „w górę / w dół” (ADR-0074, #436; wspólna z #433).
 *
 * Komponent nie zna zapisu: emituje `move(id, toIndex)`, a rodzic zmienia kolejność w store.
 * Przeciąganie idzie zdarzeniami wskaźnika, bo przeciąganie HTML5 nie działa dotykiem
 * na iOS Safari ani w Android WebView. Przyciski są drogą dla klawiatury i czytnika ekranu.
 */
import { nextTick, ref } from 'vue'
import { useI18n } from 'vue-i18n'

export interface ReorderItem {
  id: string
  /** Nazwa wiersza; używana w etykietach przycisków dla czytnika ekranu. */
  label: string
}

interface Drag {
  id: string
  index: number
  pointerId: number
  startY: number
  /** Środki wierszy w chwili startu gestu (układ nie zmienia się w trakcie przeciągania). */
  centers: number[]
  offset: number
}

const props = withDefaults(
  defineProps<{
    items: readonly T[]
    testIdPrefix?: string
    handleIcon?: string
    upIcon?: string
    downIcon?: string
  }>(),
  {
    testIdPrefix: 'reorder',
    handleIcon: 'mdi-drag-vertical',
    upIcon: 'mdi-chevron-up',
    downIcon: 'mdi-chevron-down',
  },
)
const emit = defineEmits<{ move: [id: string, toIndex: number] }>()
const { t } = useI18n()

const rootRef = ref<HTMLElement | null>(null)
const drag = ref<Drag | null>(null)

const rowCenters = (): number[] =>
  props.items.map((item) => {
    const rect = rootRef.value
      ?.querySelector(`[data-testid="${props.testIdPrefix}-row-${item.id}"]`)
      ?.getBoundingClientRect()
    return rect ? rect.top + rect.height / 2 : 0
  })

/** Próg przesunięcia to środek odstępu między sąsiednimi wierszami, więc upuszczenie na środku sąsiada zawsze go mija. */
const targetIndex = (current: Drag, dy: number): number => {
  const center = (current.centers[current.index] ?? 0) + dy
  if (dy === 0) return current.index
  return current.centers.reduce((count, c, j) => {
    if (j === current.index) return count
    if (dy > 0 && j > current.index) {
      const threshold = ((current.centers[j - 1] ?? c) + c) / 2
      return center >= threshold ? count + 1 : count
    }
    if (dy < 0 && j < current.index) {
      const threshold = (c + (current.centers[j + 1] ?? c)) / 2
      return center > threshold ? count + 1 : count
    }
    return j < current.index ? count + 1 : count
  }, 0)
}

const onPointerDown = (item: ReorderItem, index: number, event: PointerEvent): void => {
  if (event.currentTarget instanceof HTMLElement) event.currentTarget.setPointerCapture(event.pointerId)
  drag.value = {
    id: item.id,
    index,
    pointerId: event.pointerId,
    startY: event.clientY,
    centers: rowCenters(),
    offset: 0,
  }
}

const onPointerMove = (event: PointerEvent): void => {
  const current = drag.value
  if (!current || event.pointerId !== current.pointerId) return
  drag.value = { ...current, offset: event.clientY - current.startY }
}

/** Zdarzenia z innego palca nie kończą cudzego gestu (pointerId musi się zgadzać). */
const onPointerUp = (event: PointerEvent): void => {
  const current = drag.value
  if (!current || event.pointerId !== current.pointerId) return
  drag.value = null
  const to = targetIndex(current, event.clientY - current.startY)
  if (to !== current.index) emit('move', current.id, to)
}

const onPointerCancel = (event: PointerEvent): void => {
  if (drag.value?.pointerId === event.pointerId) drag.value = null
}

const rowStyle = (id: string): Record<string, string> | undefined =>
  drag.value?.id === id ? { transform: `translateY(${drag.value.offset}px)` } : undefined

/**
 * Przestawienie przenosi węzeł wiersza w DOM, więc przeglądarka gubi fokus z przycisku.
 * Po odświeżeniu wracamy na przycisk tego samego wiersza; gdy ten się wyłączył na krawędzi,
 * na przycisk w przeciwnym kierunku.
 */
const moveRow = (id: string, toIndex: number, direction: 'up' | 'down'): void => {
  emit('move', id, toIndex)
  const opposite = direction === 'up' ? 'down' : 'up'
  void nextTick(() => {
    const root = rootRef.value
    const same = root?.querySelector<HTMLElement>(`[data-testid="${props.testIdPrefix}-${direction}-${id}"]`)
    const other = root?.querySelector<HTMLElement>(`[data-testid="${props.testIdPrefix}-${opposite}-${id}"]`)
    const target = same?.getAttribute('aria-disabled') === 'true' ? other : same
    target?.focus()
  })
}
</script>

<template>
  <div ref="rootRef">
    <q-item
      v-for="(item, index) in items"
      :key="item.id"
      :data-testid="`${testIdPrefix}-row-${item.id}`"
      class="reorder-row"
      :class="{ 'reorder-row--dragging shadow-4': drag?.id === item.id }"
      :style="rowStyle(item.id)"
    >
      <q-item-section side>
        <q-btn
          flat
          round
          no-caps
          :icon="handleIcon"
          class="reorder-touch reorder-handle"
          tabindex="-1"
          aria-hidden="true"
          :data-testid="`${testIdPrefix}-handle-${item.id}`"
          @pointerdown="onPointerDown(item, index, $event)"
          @pointermove="onPointerMove"
          @pointerup="onPointerUp"
          @pointercancel="onPointerCancel"
        />
      </q-item-section>
      <q-item-section>
        <slot :item="item" />
      </q-item-section>
      <q-item-section side>
        <div class="row no-wrap">
          <q-btn
            flat
            round
            no-caps
            :icon="upIcon"
            class="reorder-touch"
            :disable="index === 0"
            :aria-label="t('settings.menuMoveUp', { title: item.label })"
            :data-testid="`${testIdPrefix}-up-${item.id}`"
            @click="moveRow(item.id, index - 1, 'up')"
          />
          <q-btn
            flat
            round
            no-caps
            :icon="downIcon"
            class="reorder-touch"
            :disable="index === items.length - 1"
            :aria-label="t('settings.menuMoveDown', { title: item.label })"
            :data-testid="`${testIdPrefix}-down-${item.id}`"
            @click="moveRow(item.id, index + 1, 'down')"
          />
        </div>
      </q-item-section>
    </q-item>
  </div>
</template>

<style scoped>
/* Strefa dotyku min. 44×44 px (AGENTS.md § 14). */
.reorder-touch {
  min-width: 44px;
  min-height: 44px;
}
/* Uchwyt przejmuje gest pionowy, zamiast przewijać stronę na telefonie. */
.reorder-handle {
  touch-action: none;
  cursor: grab;
}
.reorder-row {
  min-height: 44px;
}
.reorder-row--dragging {
  position: relative;
  z-index: 1;
  opacity: 0.92;
  background: var(--q-surface);
}
</style>
