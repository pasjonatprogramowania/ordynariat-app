<script setup lang="ts">
/**
 * Ustawienia - sekcja „Dolny pasek": wybór zakładek z menu na pasku (issue #365)
 * oraz ich kolejność (ADR-0072). Stan i reguły limitu (7 / 1) żyją w store `pinnedTabs`;
 * tu są przełączniki, uchwyty przeciągania i przyciski przesuwania.
 * Lista pokazuje wyłącznie zakładki dostępne dla bieżącej sesji.
 */
import { computed, nextTick, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { PINNED_TABS_MAX, PINNED_TABS_MIN } from '@/app/navTabs'
import { usePinDrag } from '@/composables/usePinDrag'
import { usePinnedTabsStore } from '@/stores/pinnedTabs'

const { t } = useI18n()
const pinned = usePinnedTabsStore()
const cardRef = ref<{ $el?: HTMLElement } | null>(null)

const count = computed(() => pinned.barTabs.length)
const isPinned = (id: string): boolean => pinned.barTabs.some((tab) => tab.id === id)
/** Przypięte w kolejności paska (zapis, ADR-0072): po tej liście przeciąga się i przesuwa. */
const pinnedTabs = computed(() => pinned.barTabs)
const availableTabs = computed(() => pinned.availableTabs.filter((tab) => !isPinned(tab.id)))

const { dragging, offset, start, move, end, cancel } = usePinDrag(
  () => pinnedTabs.value.length,
  (from, to) => {
    pinned.moveTab(from, to)
  },
)

/** Po przeskoczeniu przyciskiem fokus wraca do przycisku tego samego kierunku (lub przeciwnego, gdy ten jest wyłączony). */
const focusMoveButton = (id: string, direction: 'up' | 'down'): void => {
  void nextTick(() => {
    const root = cardRef.value?.$el
    const button = (dir: 'up' | 'down'): HTMLElement | null | undefined =>
      root?.querySelector<HTMLElement>(`[data-testid="settings-bottom-nav-${dir}-${id}"]`)
    const preferred = button(direction)
    const other = button(direction === 'up' ? 'down' : 'up')
    const target = preferred?.getAttribute('aria-disabled') === 'true' ? other : preferred
    target?.focus()
  })
}

/** Przycisk „w górę” (-1) albo „w dół” (+1) dla przypiętej zakładki. */
const moveRow = (index: number, step: -1 | 1): void => {
  const to = index + step
  if (!pinned.moveTab(index, to)) return
  const id = pinnedTabs.value[to]?.id
  if (id) focusMoveButton(id, step < 0 ? 'up' : 'down')
}

/** Wysokość wiersza listy to krok przeciągania; bez wiersza w DOM krok wynosi 0 (bez przesunięcia). */
const onHandleDown = (event: PointerEvent, index: number): void => {
  const handle = event.currentTarget
  const row = handle instanceof HTMLElement ? handle.closest<HTMLElement>('.q-item') : null
  start(event, index, row?.offsetHeight ?? 0)
}

/** Po przełączeniu wiersz zmienia grupę - fokus wraca na ten sam przełącznik. */
const changePin = (id: string): void => {
  const change = pinned.togglePin(id)
  if (!change.ok) return
  void nextTick(() => {
    cardRef.value?.$el?.querySelector<HTMLElement>(`[data-testid="settings-bottom-nav-${id}"]`)?.focus()
  })
}
</script>

<template>
  <q-card ref="cardRef" flat bordered class="q-pa-md q-mb-md" data-testid="settings-bottom-nav">
    <div class="row items-center q-gutter-md">
      <q-icon name="mdi-pin" color="primary" size="28px" />
      <div class="col">
        <p class="text-body1 text-weight-bold">{{ t('settings.bottomNavTitle') }}</p>
        <p class="text-body1 text-grey-7" data-testid="settings-bottom-nav-hint">
          {{ t('settings.bottomNavHint') }}
        </p>
      </div>
    </div>

    <p class="text-body1 q-mt-sm" data-testid="settings-bottom-nav-count">
      {{ t('settings.bottomNavCount', { count, max: PINNED_TABS_MAX }) }}
    </p>
    <p v-if="count >= PINNED_TABS_MAX" class="text-body1 text-negative" role="status">
      {{ t('settings.bottomNavFull') }}
    </p>
    <p v-else-if="count <= PINNED_TABS_MIN" class="text-body1 text-negative" role="status">
      {{ t('settings.bottomNavMinHint') }}
    </p>

    <p
      v-if="pinnedTabs.length > 0"
      class="text-body1 text-weight-bold q-mt-md q-mb-xs"
      data-testid="settings-bottom-nav-group-pinned"
    >
      {{ t('settings.bottomNavPinnedGroup') }}
    </p>
    <p
      v-if="pinnedTabs.length > 1"
      class="text-body1 text-grey-7 q-mb-xs"
      data-testid="settings-bottom-nav-order-hint"
    >
      {{ t('settings.bottomNavOrderHint') }}
    </p>
    <q-list v-if="pinnedTabs.length > 0">
      <!-- Bez tag="label" na QItem: jeden przystanek Tab na wiersz (przełącznik z etykietą). -->
      <q-item
        v-for="(tab, index) in pinnedTabs"
        :key="tab.id"
        class="bottom-nav-row"
        :class="{ 'bottom-nav-row--dragging shadow-4': dragging === index }"
        :style="dragging === index ? { transform: `translateY(${offset}px)` } : undefined"
        :data-testid="`settings-bottom-nav-row-${tab.id}`"
      >
        <!-- Uchwyt to tylko mysz i dotyk: poza tabulatorem i ukryty przed czytnikiem; klawiaturę obsługują przyciski „Przesuń w górę” i „Przesuń w dół” (ADR-0072). -->
        <q-btn
          flat
          round
          icon="mdi-drag"
          class="bottom-nav-move bottom-nav-handle"
          tabindex="-1"
          aria-hidden="true"
          :data-testid="`settings-bottom-nav-handle-${tab.id}`"
          @pointerdown="onHandleDown($event, index)"
          @pointermove="move"
          @pointerup="end"
          @pointercancel="cancel"
        />
        <q-item-section>
          <q-toggle
            :model-value="true"
            :label="t(tab.titleKey)"
            left-label
            class="full-width justify-between bottom-nav-toggle"
            :disable="!pinned.canToggle(tab.id)"
            :data-testid="`settings-bottom-nav-${tab.id}`"
            @update:model-value="changePin(tab.id)"
          />
        </q-item-section>
        <div class="row no-wrap">
          <q-btn
            flat
            round
            icon="mdi-arrow-up"
            class="bottom-nav-move"
            :disable="index === 0"
            :aria-label="t('settings.bottomNavMoveUp', { title: t(tab.titleKey) })"
            :data-testid="`settings-bottom-nav-up-${tab.id}`"
            @click="moveRow(index, -1)"
          />
          <q-btn
            flat
            round
            icon="mdi-arrow-down"
            class="bottom-nav-move"
            :disable="index === pinnedTabs.length - 1"
            :aria-label="t('settings.bottomNavMoveDown', { title: t(tab.titleKey) })"
            :data-testid="`settings-bottom-nav-down-${tab.id}`"
            @click="moveRow(index, 1)"
          />
        </div>
      </q-item>
    </q-list>

    <p
      v-if="availableTabs.length > 0"
      class="text-body1 text-weight-bold q-mt-md q-mb-xs"
      data-testid="settings-bottom-nav-group-available"
    >
      {{ t('settings.bottomNavAvailableGroup') }}
    </p>
    <q-list v-if="availableTabs.length > 0">
      <q-item v-for="tab in availableTabs" :key="tab.id">
        <q-item-section>
          <q-toggle
            :model-value="false"
            :label="t(tab.titleKey)"
            left-label
            class="full-width justify-between bottom-nav-toggle"
            :disable="!pinned.canToggle(tab.id)"
            :data-testid="`settings-bottom-nav-${tab.id}`"
            @update:model-value="changePin(tab.id)"
          />
        </q-item-section>
      </q-item>
    </q-list>

    <q-btn
      flat
      no-caps
      color="primary"
      class="q-mt-sm q-btn--action"
      :label="t('settings.bottomNavReset')"
      data-testid="settings-bottom-nav-reset"
      @click="pinned.reset()"
    />
  </q-card>
</template>

<style scoped>
/* Strefa dotyku min. 44 px (AGENTS.md § 14). */
.bottom-nav-toggle {
  min-height: 44px;
}
.bottom-nav-move {
  min-width: 44px;
  min-height: 44px;
}
/* Uchwyt przejmuje gest palca tylko na sobie; reszta listy przewija się normalnie. */
.bottom-nav-handle {
  touch-action: none;
  cursor: grab;
}
.bottom-nav-row--dragging {
  position: relative;
  z-index: 1;
  background: var(--q-surface);
}
</style>
