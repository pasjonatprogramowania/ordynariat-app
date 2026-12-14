<script setup lang="ts">
/**
 * Ustawienia - sekcja „Menu": ukrywanie i kolejność zakładek w szufladzie (ADR-0074, issue #436).
 * Stan i reguły (minimum jedna widoczna pozycja, kolejność w sekcji) żyją w store `menuTabs`.
 * Wiersze to wspólny `ReorderList`; tu są tylko przełączniki i etykiety sekcji.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import ReorderList, { type ReorderItem } from '@ordynariat/ui/ReorderList.vue'
import type { TabSection } from '@/app/navTabs'
import { useMenuTabsStore } from '@/stores/menuTabs'

const { t } = useI18n()
const menu = useMenuTabsStore()

/** Literały kluczy zostają w `t(...)`, żeby skaner T-13 widział je jako użyte. */
const groupTitle = (key: TabSection): string =>
  key === 'general' ? t('settings.menuGroupGeneral') : t('settings.menuGroupPilgrimage')

/** Sekcje ustawień z etykietami wierszy (także ukrytych). */
const groups = computed(() =>
  menu.settingsSections.map((section) => ({
    key: section.key,
    title: groupTitle(section.key),
    items: section.tabs.map((tab) => ({ id: tab.id, label: t(tab.titleKey) })),
  })),
)

/** Ostatnia widoczna pozycja w szufladzie: wyjaśniamy, dlaczego nie da się jej ukryć. */
const onlyOneVisible = computed(() => menu.visibleCount <= 1)

const setVisible = (id: string, visible: boolean): void => {
  menu.setHidden(id, !visible)
}
</script>

<template>
  <q-card flat bordered class="q-pa-md q-mb-md" data-testid="settings-menu">
    <div class="row items-center q-gutter-md">
      <q-icon name="mdi-menu" color="primary" size="28px" />
      <div class="col">
        <p class="text-body1 text-weight-bold">{{ t('settings.menuTitle') }}</p>
        <p class="text-body1 text-grey-7" data-testid="settings-menu-hint">{{ t('settings.menuHint') }}</p>
      </div>
    </div>

    <p v-if="onlyOneVisible" class="text-body1 text-negative q-mt-sm" role="status">
      {{ t('settings.menuLastHint') }}
    </p>

    <section
      v-for="group in groups"
      :key="group.key"
      class="q-mt-md"
      :data-testid="`settings-menu-group-${group.key}`"
    >
      <p class="text-body1 text-weight-bold q-mb-xs">{{ group.title }}</p>
      <ReorderList
        :items="group.items"
        :move-up-label="(item: ReorderItem) => t('settings.menuMoveUp', { title: item.label })"
        :move-down-label="(item: ReorderItem) => t('settings.menuMoveDown', { title: item.label })"
        @move="(id, toIndex) => menu.moveTo(group.key, id, toIndex)"
      >
        <template #default="{ item }">
          <!-- Bez tag="label" na QItem: przełącznik ma własną etykietę; góra / dół to druga droga klawiatury. -->
          <q-toggle
            :model-value="!menu.isHidden(item.id)"
            :label="item.label"
            left-label
            class="full-width justify-between menu-toggle"
            :disable="!menu.isHidden(item.id) && !menu.canHide(item.id)"
            :data-testid="`settings-menu-${item.id}`"
            @update:model-value="(visible: boolean) => setVisible(item.id, visible)"
          />
        </template>
      </ReorderList>
    </section>

    <q-btn
      flat
      no-caps
      color="primary"
      class="q-mt-sm q-btn--action"
      :label="t('settings.menuReset')"
      data-testid="settings-menu-reset"
      @click="menu.reset()"
    />
  </q-card>
</template>

<style scoped>
/* Strefa dotyku min. 44 px (AGENTS.md § 14). */
.menu-toggle {
  min-height: 44px;
}
</style>
