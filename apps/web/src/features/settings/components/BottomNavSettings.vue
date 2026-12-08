<script setup lang="ts">
/**
 * Ustawienia - sekcja „Dolny pasek": wybór zakładek z menu na pasku (issue #365).
 * Stan i reguły limitu (5 / 1) żyją w store `pinnedTabs`; tu są tylko przełączniki.
 * Lista pokazuje wyłącznie zakładki dostępne dla bieżącej sesji.
 */
import { computed, nextTick, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { PINNED_TABS_MAX, PINNED_TABS_MIN } from '@/app/navTabs'
import { usePinnedTabsStore } from '@/stores/pinnedTabs'

const { t } = useI18n()
const pinned = usePinnedTabsStore()
const cardRef = ref<{ $el?: HTMLElement } | null>(null)

const count = computed(() => pinned.barTabs.length)
const isPinned = (id: string): boolean => pinned.barTabs.some((tab) => tab.id === id)
/** Przypięte najpierw: przy pełnym pasku to one są jedyną drogą do zmiany. */
const pinnedTabs = computed(() => pinned.availableTabs.filter((tab) => isPinned(tab.id)))
const availableTabs = computed(() => pinned.availableTabs.filter((tab) => !isPinned(tab.id)))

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
    <q-list v-if="pinnedTabs.length > 0">
      <!-- Bez tag="label" na QItem: jeden przystanek Tab na wiersz (przełącznik z etykietą). -->
      <q-item v-for="tab in pinnedTabs" :key="tab.id">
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
</style>
