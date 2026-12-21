<script setup lang="ts">
/**
 * Msza na żywo (ADR-0105, ADR-0112): odbiornik transmisji tłumaczenia mszy
 * nadawanego przez organizatora. Odtwarzacz żyje w `useLiveMassStore`, więc
 * wyjście z widoku nie przerywa dźwięku; panel jest wspólny z adminem.
 */
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import LiveMassPanel from '@ordynariat/ui/LiveMassPanel.vue'
import { useSessionStore } from '@/stores/session'
import { useLiveMassStore } from '@/stores/liveMass'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const session = useSessionStore()
const liveMass = useLiveMassStore()
</script>

<template>
  <LiveMassPanel
    :player="liveMass"
    :pairing-link="route.fullPath"
    @link-consumed="router.replace({ query: {} })"
    :is-authenticated="session.isAuthenticated"
    :login-label="t('account.loginCta')"
    @login="router.push({ name: 'logowanie' })"
  />
</template>
