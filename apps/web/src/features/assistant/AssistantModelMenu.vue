<script setup lang="ts">
/**
 * Wybór modelu asystenta (ADR-0064, ADR-0081): modele w telefonie od najmniejszego i OpenRouter,
 * menu jak w innych czatbotach. Emituje wybór i prośbę o usunięcie pobranego modelu; zgodę,
 * potwierdzenie i czyszczenie obsługuje widok.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { AssistantLocalModelKey } from '@ordynariat/shared'

export type ModelChoice = AssistantLocalModelKey | 'openrouter'

const props = defineProps<{ current: ModelChoice; disable?: boolean; canRemove?: boolean }>()
const emit = defineEmits<{ select: [choice: ModelChoice]; remove: [] }>()
const { t } = useI18n()

const options: { value: ModelChoice; icon: string; label: string; caption: string; testId: string }[] = [
  {
    value: 'small',
    icon: 'mdi-signal-cellular-1',
    label: 'assistant.localModelSmall',
    caption: 'assistant.localModelSmallCaption',
    testId: 'assistant-use-local-small',
  },
  {
    value: 'standard',
    icon: 'mdi-signal-cellular-2',
    label: 'assistant.localModelStandard',
    caption: 'assistant.localModelStandardCaption',
    testId: 'assistant-use-local',
  },
  {
    value: 'medium',
    icon: 'mdi-signal-cellular-3',
    label: 'assistant.localModelMedium',
    caption: 'assistant.localModelMediumCaption',
    testId: 'assistant-use-local-medium',
  },
  {
    value: 'openrouter',
    icon: 'mdi-cloud-outline',
    label: 'assistant.modeOpenRouter',
    caption: 'assistant.modeOpenRouterCaption',
    testId: 'assistant-use-openrouter',
  },
]

const currentOption = computed(() => options.find((o) => o.value === props.current) ?? options[1]!)
const currentLabel = computed(() =>
  props.current === 'openrouter' ? t('assistant.modeOpenRouter') : t('assistant.modeLocalShort'),
)

const choose = (value: ModelChoice): void => {
  if (value !== props.current) emit('select', value)
}
</script>

<template>
  <q-btn
    flat
    no-caps
    no-wrap
    class="assistant-model"
    :icon="currentOption.icon"
    icon-right="mdi-chevron-down"
    :aria-label="`${t('assistant.changeModel')}: ${t(currentOption.label)}`"
    :disable="disable"
    data-testid="assistant-provider"
  >
    <!-- Na wąskim ekranie tylko ikona i strzałka; nazwa modelu jest w aria-label. -->
    <span class="gt-xs q-ml-sm">{{ currentLabel }}</span>
    <q-menu anchor="bottom right" self="top right" class="assistant-model__menu">
      <q-list role="menu" :aria-label="t('assistant.changeModel')">
        <q-item
          v-for="option in options"
          :key="option.value"
          v-close-popup
          clickable
          role="menuitemradio"
          :aria-checked="option.value === current ? 'true' : 'false'"
          :active="option.value === current"
          class="assistant-model__item"
          :data-testid="option.testId"
          @click="choose(option.value)"
        >
          <q-item-section avatar>
            <q-icon :name="option.icon" aria-hidden="true" />
          </q-item-section>
          <q-item-section>
            <q-item-label>{{ t(option.label) }}</q-item-label>
            <q-item-label caption>{{ t(option.caption) }}</q-item-label>
          </q-item-section>
          <q-item-section side>
            <q-icon v-if="option.value === current" name="mdi-check" aria-hidden="true" />
          </q-item-section>
        </q-item>
        <template v-if="canRemove">
          <q-separator />
          <q-item
            v-close-popup
            clickable
            role="menuitem"
            class="assistant-model__item"
            data-testid="assistant-remove-model"
            @click="emit('remove')"
          >
            <q-item-section avatar>
              <q-icon name="mdi-delete-outline" aria-hidden="true" />
            </q-item-section>
            <q-item-section>
              <q-item-label>{{ t('assistant.removeModel') }}</q-item-label>
              <q-item-label caption>{{ t('assistant.removeModelCaption') }}</q-item-label>
            </q-item-section>
          </q-item>
        </template>
      </q-list>
    </q-menu>
  </q-btn>
</template>

<style scoped>
.assistant-model {
  min-height: 44px;
  min-width: 44px;
  border-radius: 12px;
}
.assistant-model__item {
  min-height: 56px;
  max-width: 320px;
}
</style>
