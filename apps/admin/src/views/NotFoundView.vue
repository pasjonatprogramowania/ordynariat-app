<script setup lang="ts">
/** Własny widok 404 panelu - bez cichego przekierowania (ADR-0007 § 9). */
import { useI18n } from 'vue-i18n'

const { t } = useI18n()
</script>

<template>
  <div class="q-layout-padding">
    <div class="q-mx-auto" style="max-width: 480px">
      <p class="text-body2 text-grey-7 q-mb-md">{{ t('notFound.description') }}</p>
      <q-btn color="primary" no-caps :label="t('notFound.cta')" :to="{ name: 'admin-pilgrimages' }" />
    </div>
  </div>
</template>
