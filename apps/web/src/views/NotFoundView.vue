<script setup lang="ts">
/** 404 - jawna informacja o nieznanej trasie (ADR-0007 § 9). */
import { useI18n } from 'vue-i18n'

const { t } = useI18n()
</script>

<template>
  <q-page padding class="text-center q-py-xl">
    <q-icon name="mdi-map-marker-off" size="56px" color="primary" />
    <h1 class="text-h5 q-mt-md">{{ t('notFound.title') }}</h1>
    <p class="text-body2 text-grey-7 q-mt-sm">{{ t('notFound.description') }}</p>
    <q-btn color="primary" no-caps class="q-mt-md" :label="t('notFound.cta')" :to="{ name: 'plan' }" />
  </q-page>
</template>
