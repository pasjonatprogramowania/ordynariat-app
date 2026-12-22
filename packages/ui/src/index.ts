/**
 * Publiczne API `packages/ui` - wspólna warstwa UI obu aplikacji.
 *
 * Komponenty zbudowane na Quasarze (ADR-0015). Styl pochodzi wyłącznie
 * z Quasara - pakiet nie zawiera własnych reguł CSS.
 */
export { default as AppShell } from './components/AppShell.vue'
export { default as EmptyState } from './components/EmptyState.vue'
export { default as ListSkeleton } from './components/ListSkeleton.vue'
export { default as ChordDiagram } from './components/ChordDiagram.vue'
export { default as RichText } from './components/RichText.vue'
export { default as OtpCodeInput } from './components/OtpCodeInput.vue'
export { default as ResendCooldown } from './components/ResendCooldown.vue'
export { default as PilgrimageSwitcher } from './components/PilgrimageSwitcher.vue'
export { describeChord, normalizePolishChord, transposeChord, ukuleleShape } from './chords.js'
export type { ChordDescription, UkuleleShape } from './chords.js'
export { useClipboard } from './composables/useClipboard.js'
export type { CopyOptions } from './composables/useClipboard.js'
export { copyText } from './utils/clipboard.js'
export { sanitizeRichText } from './utils/sanitizeHtml.js'
export { escapeHtml } from './utils/escapeText.js'
export {
  ordinariatBrand,
  ordinariatDarkBrand,
  ordinariatNotifyOptions,
  ordinariatDialogOptions,
  themeBackground,
} from './quasar-brand.js'

/**
 * Ścieżka do pliku ze zmiennymi SASS Quasara - jedynego miejsca zmiany
 * wyglądu (promień 12 px, krój Poppins). Używana w `vite.config` aplikacji
 * jako `quasar({ sassVariables: quasarSassVariables })`.
 */
export const quasarSassVariables = 'src/quasar-variables.sass'
export { default as UserAvatar } from './components/UserAvatar.vue'
export { default as ChatListPanel } from './components/chat/ChatListPanel.vue'
export { default as ChatRoomPanel } from './components/chat/ChatRoomPanel.vue'
export { default as ChatPinBanner } from './components/chat/ChatPinBanner.vue'
export { default as ChatPollCard } from './components/chat/ChatPollCard.vue'
export { default as ChatNewDirectDialog } from './components/chat/ChatNewDirectDialog.vue'
export { default as ChatRoomInfoDialog } from './components/chat/ChatRoomInfoDialog.vue'
export { default as ChatRoomPrefsDialog } from './components/chat/ChatRoomPrefsDialog.vue'
export { default as ChatPinsManageDialog } from './components/chat/ChatPinsManageDialog.vue'
export { default as ChatAnnouncementDialog } from './components/chat/ChatAnnouncementDialog.vue'
export { default as ChatAttachmentList } from './components/chat/ChatAttachmentList.vue'
export { default as ChatSecurityCard } from './components/chat/ChatSecurityCard.vue'
export * from './utils/chat.js'
export { default as ChatE2eeQrUnlockDialog } from './components/chat/ChatE2eeQrUnlockDialog.vue'
export { default as ChatE2eeQrApproveDialog } from './components/chat/ChatE2eeQrApproveDialog.vue'
export { encodePairingQr, parsePairingQr } from './components/chat/chatQrPairingPayload.js'
export type { PairingQrData, PairingQrParseResult } from './components/chat/chatQrPairingPayload.js'
export { default as PilgrimSongPreview } from './components/preview/PilgrimSongPreview.vue'
export { default as PilgrimPrayerPreview } from './components/preview/PilgrimPrayerPreview.vue'
export { default as PilgrimPlanPreview } from './components/preview/PilgrimPlanPreview.vue'
export { default as PilgrimNewsPreview } from './components/preview/PilgrimNewsPreview.vue'
export { default as PilgrimDocumentsPreview } from './components/preview/PilgrimDocumentsPreview.vue'
export { splitPrayerSections } from './utils/prayerSections.js'
