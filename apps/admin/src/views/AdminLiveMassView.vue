<script setup lang="ts">
/**
 * Msza na żywo w panelu (#650): wspólny panel odtwarzacza zamiast przekierowania
 * do aplikacji pielgrzyma. Dźwięk gra dalej po zmianie zakładki (ADR-0112).
 */
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import LiveMassPanel from '@ordynariat/ui/LiveMassPanel.vue'
import { useAdminSessionStore } from '@/stores/adminSession'
import { useLiveMassStore } from '@/stores/liveMass'

const { t } = useI18n()
const router = useRouter()
const session = useAdminSessionStore()
const liveMass = useLiveMassStore()
</script>

<template>
  <LiveMassPanel
    :player="liveMass"
    :is-authenticated="session.isAuthenticated"
    :login-label="t('nav.login')"
    @login="router.push({ name: 'admin-login' })"
  />
</template>
