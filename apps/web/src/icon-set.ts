/**
 * Ikony aplikacji jako SVG zamiast fontu MDI (P-08/P-09).
 *
 * Font MDI to ~404 kB pliku i ~418 kB CSS, które trafiały do precache i do
 * krytycznej ścieżki startu. Importujemy tylko używane glify; każde `mdi-*`
 * w szablonach musi mieć wpis tutaj - pilnuje tego test `icons.spec.ts`.
 */
import svgMdiV7 from 'quasar/icon-set/svg-mdi-v7'
import {
  mdiAccountCircle,
  mdiAccountGroup,
  mdiAccountLockOutline,
  mdiArrowLeft,
  mdiArrowRight,
  mdiBookOffOutline,
  mdiBookOpenVariant,
  mdiBullhorn,
  mdiCalendarMonth,
  mdiCalendarRemove,
  mdiChevronRight,
  mdiChurch,
  mdiClockOutline,
  mdiCloudOffOutline,
  mdiCog,
  mdiContentCopy,
  mdiCrosshairsGps,
  mdiDelete,
  mdiDeleteOutline,
  mdiDownload,
  mdiFileDocumentOutline,
  mdiFilePdfBox,
  mdiFlagVariant,
  mdiFormatSize,
  mdiForumOutline,
  mdiHeart,
  mdiHeartOutline,
  mdiLifebuoy,
  mdiLogin,
  mdiLogout,
  mdiMagnify,
  mdiMapMarkerOff,
  mdiMapMarkerOffOutline,
  mdiMapMarkerOutline,
  mdiMapOutline,
  mdiMenu,
  mdiMusicNote,
  mdiMusicOff,
  mdiNavigation,
  mdiPencil,
  mdiPhone,
  mdiPrinterOutline,
  mdiShareVariant,
  mdiThemeLightDark,
  mdiTranslate,
  mdiUpdate,
} from '@quasar/extras/mdi-v7'

/** Glify dostępne w aplikacji - klucz to nazwa używana w `icon="..."`. */
export const pilgrimIcons: Readonly<Record<string, string>> = {
  'mdi-account-circle': mdiAccountCircle,
  'mdi-account-group': mdiAccountGroup,
  'mdi-account-lock-outline': mdiAccountLockOutline,
  'mdi-arrow-left': mdiArrowLeft,
  'mdi-arrow-right': mdiArrowRight,
  'mdi-book-off-outline': mdiBookOffOutline,
  'mdi-book-open-variant': mdiBookOpenVariant,
  'mdi-bullhorn': mdiBullhorn,
  'mdi-calendar-month': mdiCalendarMonth,
  'mdi-calendar-remove': mdiCalendarRemove,
  'mdi-chevron-right': mdiChevronRight,
  'mdi-church': mdiChurch,
  'mdi-clock-outline': mdiClockOutline,
  'mdi-cloud-off-outline': mdiCloudOffOutline,
  'mdi-cog': mdiCog,
  'mdi-content-copy': mdiContentCopy,
  'mdi-crosshairs-gps': mdiCrosshairsGps,
  'mdi-delete': mdiDelete,
  'mdi-delete-outline': mdiDeleteOutline,
  'mdi-download': mdiDownload,
  'mdi-file-document-outline': mdiFileDocumentOutline,
  'mdi-file-pdf-box': mdiFilePdfBox,
  'mdi-flag-variant': mdiFlagVariant,
  'mdi-format-size': mdiFormatSize,
  'mdi-forum-outline': mdiForumOutline,
  'mdi-heart': mdiHeart,
  'mdi-heart-outline': mdiHeartOutline,
  'mdi-lifebuoy': mdiLifebuoy,
  'mdi-login': mdiLogin,
  'mdi-logout': mdiLogout,
  'mdi-magnify': mdiMagnify,
  'mdi-map-marker-off': mdiMapMarkerOff,
  'mdi-map-marker-off-outline': mdiMapMarkerOffOutline,
  'mdi-map-marker-outline': mdiMapMarkerOutline,
  'mdi-map-outline': mdiMapOutline,
  'mdi-menu': mdiMenu,
  'mdi-music-note': mdiMusicNote,
  'mdi-music-off': mdiMusicOff,
  'mdi-navigation': mdiNavigation,
  'mdi-pencil': mdiPencil,
  'mdi-phone': mdiPhone,
  'mdi-printer-outline': mdiPrinterOutline,
  'mdi-share-variant': mdiShareVariant,
  'mdi-theme-light-dark': mdiThemeLightDark,
  'mdi-translate': mdiTranslate,
  'mdi-update': mdiUpdate,
}

/** Zestaw Quasara (strzałki, checkboxy itd.) + nasze glify nazwane po staremu. */
export const pilgrimIconSet = svgMdiV7

/** Tłumaczy `mdi-*` z szablonów na ścieżkę SVG; nieznane zostawia Quasarowi. */
export const mapPilgrimIcon = (name: string): { icon: string } | undefined => {
  const icon = pilgrimIcons[name]
  return icon === undefined ? undefined : { icon }
}
