<script setup lang="ts">
/**
 * Pojedynczy checkbox zgody (R-02).
 * Zawsze renderuje się niezaznaczony - wartość pochodzi wyłącznie z formularza,
 * nigdy z localStorage ani profilu. Link do klauzuli otwiera się w nowej karcie.
 */
withDefaults(
  defineProps<{
    label: string
    description?: string
    policyUrl?: string
    error?: string
    testid?: string
    required?: boolean
  }>(),
  {
    description: '',
    policyUrl: '',
    error: '',
    testid: 'consent',
    required: false,
  },
)

/** Zaznaczenie zgody: `v-model` z rodzica; bez niego checkbox trzyma stan lokalnie. */
const checked = defineModel<boolean>({ default: false })
</script>

<template>
  <div class="q-mb-sm" :data-testid="testid">
    <q-checkbox
      :model-value="checked"
      :label="label"
      :error="!!error"
      :error-message="error"
      @update:model-value="(value) => (checked = value === true)"
    />
    <p v-if="description" class="text-body1 text-grey-8 q-mt-none q-mb-xs q-ml-md">
      {{ description }}
    </p>
    <a
      v-if="policyUrl"
      :href="policyUrl"
      target="_blank"
      rel="noopener noreferrer"
      class="utd-consent-policy text-body1 text-primary q-ml-md"
      data-testid="consent-policy-link"
    >
      Pełna klauzula informacyjna
    </a>
  </div>
</template>

<style scoped>
.utd-consent-policy {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
}
</style>
