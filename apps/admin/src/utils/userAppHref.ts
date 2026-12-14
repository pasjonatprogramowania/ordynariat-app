/**
 * Adres aplikacji pielgrzyma spod panelu organizatora.
 *
 * Panel i aplikacja pielgrzyma to osobne aplikacje (osobne base i router),
 * więc powrót jest zwykłym `href`, nie trasą routera. W APK panel żyje pod
 * `www/admin/index.html` z hash-routerem, a aplikacja pielgrzyma pod
 * `www/index.html` - stąd względny adres z hashem (A-14, ADR-0032).
 */
import { isCordovaApp } from '@ordynariat/shared/cordova/files'

export type AppFeaturePath = 'msza' | 'tlumacz' | 'asystent'

/** Href logowania pielgrzyma: `/logowanie?switch=1` na webie, hash-href w Cordovie. */
export const userAppHref = (): string =>
  isCordovaApp() ? '../index.html#/logowanie?switch=1' : '/logowanie?switch=1'

/** Href funkcji aplikacji pielgrzyma uruchamianej z panelu (ADR-0090). */
export const userAppFeatureHref = (feature: AppFeaturePath): string =>
  isCordovaApp() ? `../index.html#/${feature}` : `/${feature}`
