<script lang="ts">
/**
 * Wybór ikony punktu - wyłącznie Quasar (QInput + QMenu + q-btn),
 * działa w Cordova WebView. Lista MDI ograniczona do glifów, które
 * istnieją też w SVG-secie aplikacji pielgrzyma (`apps/web/src/icon-set.ts`),
 * żeby ikona z pickera renderowała się na obu mapach.
 */
/** Glify MDI dostępne w pickrze (kebab-case, z prefiksem `mdi-`). */
export const MAP_ICONS: Readonly<string[]> = [
  'mdi-map-marker',
  'mdi-map-marker-outline',
  'mdi-parking',
  'mdi-cart-outline',
  'mdi-silverware-fork-knife',
  'mdi-flag-outline',
  'mdi-camera-outline',
  'mdi-bed-outline',
  'mdi-church',
  'mdi-city-variant-outline',
  'mdi-play-circle-outline',
  'mdi-cross',
  'mdi-bookmark',
  'mdi-navigation',
  'mdi-information-outline',
  'mdi-lifebuoy',
  'mdi-phone',
  'mdi-heart-outline',
]

/** Emoji do szybkiego wyboru (własne emoji można też wpisać z klawiatury). */
export const MAP_EMOJIS: Readonly<string[]> = [
  '📍',
  '⛪',
  '🏕️',
  '⛺',
  '🍽️',
  '☕',
  '💧',
  '🅿️',
  '🏥',
  '🚻',
  'ℹ️',
  '⭐',
  '🚶',
  '🚌',
]
</script>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

const props = defineProps<{ modelValue: string }>()
const emit = defineEmits<{ (e: 'update:modelValue', value: string): void }>()

const { t } = useI18n()
const search = ref('')

const filteredIcons = computed(() => {
  const query = search.value.trim().toLowerCase()
  if (!query) return MAP_ICONS
  return MAP_ICONS.filter((name) => name.toLowerCase().includes(query))
})

const pick = (value: string): void => {
  search.value = ''
  emit('update:modelValue', value)
}
</script>

<template>
  <q-input
    :model-value="props.modelValue"
    :label="t('mapPoints.icon')"
    :hint="t('mapPoints.iconHint')"
    outlined
    stack-label
    clearable
    data-testid="admin-icon-picker"
    @update:model-value="emit('update:modelValue', String($event ?? ''))"
  >
    <template #append>
      <q-btn flat round dense icon="mdi-emoticon-outline" :aria-label="t('mapPoints.icon')">
        <q-menu anchor="bottom right" self="top right" :offset="[0, 8]">
          <div class="q-pa-sm" style="width: 300px; max-height: 320px; overflow-y: auto">
            <q-input
              v-model="search"
              :label="t('mapPoints.iconSearch')"
              outlined
              dense
              clearable
              class="q-mb-sm"
            />
            <div class="text-caption text-grey-7 q-mb-xs">{{ t('mapPoints.iconMdi') }}</div>
            <div class="row q-gutter-xs q-mb-sm">
              <q-btn
                v-for="name in filteredIcons"
                :key="name"
                flat
                dense
                :icon="name"
                :color="props.modelValue === name ? 'primary' : undefined"
                class="utd-touch"
                :aria-label="name"
                @click="pick(name)"
              />
            </div>
            <div class="text-caption text-grey-7 q-mb-xs">{{ t('mapPoints.iconEmoji') }}</div>
            <div class="row q-gutter-xs">
              <q-btn
                v-for="emoji in MAP_EMOJIS"
                :key="emoji"
                flat
                dense
                :label="emoji"
                :color="props.modelValue === emoji ? 'primary' : undefined"
                class="utd-touch"
                :aria-label="emoji"
                @click="pick(emoji)"
              />
            </div>
          </div>
        </q-menu>
      </q-btn>
    </template>
  </q-input>
</template>

<style scoped>
.utd-touch {
  min-width: 44px;
  min-height: 44px;
}
</style>
