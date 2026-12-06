<script setup lang="ts">
/**
 * Ustawienia - sekcja „Dolny pasek": wybór zakładek z menu na pasku (issue #365).
 * Stan i reguły limitu (5 / 1) żyją w store `pinnedTabs`; tu są tylko przełączniki.
 * Lista pokazuje wyłącznie zakładki dostępne dla bieżącej sesji.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { PINNED_TABS_MAX, PINNED_TABS_MIN } from '@/app/navTabs'
import { usePinnedTabsStore } from '@/stores/pinnedTabs'

const { t } = useI18n()
const pinned = usePinnedTabsStore()

const count = computed(() => pinned.barTabs.length)
const isPinned = (id: string): boolean => pinned.barTabs.some((tab) => tab.id === id)
</script>

<template>
  <q-card flat bordered class="q-pa-md q-mb-md" data-testid="settings-bottom-nav">
    <div class="row items-center q-gutter-md">
      <q-icon name="mdi-pin" color="primary" size="28px" />
      <div class="col">
        <p class="text-body1 text-weight-bold">{{ t('settings.bottomNavTitle') }}</p>
        <p class="text-caption text-grey-7">{{ t('settings.bottomNavHint') }}</p>
      </div>
    </div>

    <p class="text-body2 q-mt-sm" data-testid="settings-bottom-nav-count">
      {{ t('settings.bottomNavCount', { count, max: PINNED_TABS_MAX }) }}
    </p>
    <p v-if="count >= PINNED_TABS_MAX" class="text-caption text-negative" role="status">
      {{ t('settings.bottomNavFull') }}
    </p>
    <p v-else-if="count <= PINNED_TABS_MIN" class="text-caption text-negative" role="status">
      {{ t('settings.bottomNavMinHint') }}
    </p>

    <q-list>
      <!-- role=listitem: QItem z tag="label" sam ustawia role="button" i łamie ARIA listy. -->
      <q-item v-for="tab in pinned.availableTabs" :key="tab.id" tag="label" role="listitem">
        <q-item-section>{{ t(tab.titleKey) }}</q-item-section>
        <q-item-section side>
          <q-toggle
            :model-value="isPinned(tab.id)"
            :disable="!pinned.canToggle(tab.id)"
            :data-testid="`settings-bottom-nav-${tab.id}`"
            :aria-label="t(tab.titleKey)"
            @update:model-value="pinned.togglePin(tab.id)"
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
