/**
 * Manifest PWA - komplet pól wymaganych przy instalacji (P-06, ADR-0005 § 1).
 *
 * Osobny moduł, a nie obiekt w `vite.config.ts`, żeby dał się przetestować
 * bez uruchamiania całego buildu. `id` i `start_url` muszą być zgodne z `base`.
 */
import type { ManifestOptions } from 'vite-plugin-pwa'

export const manifestOptions: Partial<ManifestOptions> = {
  id: '/pielgrzym/',
  name: 'Cyfrowy Przewodnik Pielgrzyma',
  short_name: 'Przewodnik',
  description: 'Plan, modlitwy, śpiewnik i mapa pielgrzymki Ordynariatu Polowego.',
  lang: 'pl',
  dir: 'ltr',
  start_url: '/plan',
  scope: '/',
  display: 'standalone',
  display_override: ['standalone'],
  orientation: 'portrait',
  background_color: '#E6E6E6',
  theme_color: '#35444C',
  categories: ['travel', 'lifestyle'],
  icons: [
    { src: '/icons/icon-96.png', sizes: '96x96', type: 'image/png', purpose: 'any' },
    { src: '/icons/icon-180.png', sizes: '180x180', type: 'image/png', purpose: 'any' },
    { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    {
      src: '/icons/icon-maskable-512.png',
      sizes: '512x512',
      type: 'image/png',
      purpose: 'maskable',
    },
  ],
  shortcuts: [
    {
      name: 'Plan pielgrzymki',
      short_name: 'Plan',
      url: '/plan',
      icons: [{ src: '/icons/icon-96.png', sizes: '96x96', type: 'image/png' }],
    },
    {
      name: 'Śpiewnik',
      short_name: 'Śpiewnik',
      url: '/spiewnik',
      icons: [{ src: '/icons/icon-96.png', sizes: '96x96', type: 'image/png' }],
    },
    {
      name: 'Moje konto',
      short_name: 'Konto',
      url: '/moje-konto',
      icons: [{ src: '/icons/icon-96.png', sizes: '96x96', type: 'image/png' }],
    },
  ],
  screenshots: [
    {
      src: '/screenshots/pielgrzym-plan-1080x1920.png',
      sizes: '1080x1920',
      type: 'image/png',
      form_factor: 'narrow',
      label: 'Plan dnia pielgrzymki',
    },
    {
      src: '/screenshots/pielgrzym-spiewnik-1080x1920.png',
      sizes: '1080x1920',
      type: 'image/png',
      form_factor: 'narrow',
      label: 'Śpiewnik z akordami',
    },
  ],
}
