import i18n from "i18next";
import Backend from "i18next-http-backend";
import LanguageDetector from "i18next-browser-languagedetector";
import { initReactI18next } from "react-i18next";
import { resolveSupportedLocale, SUPPORTED_LOCALES } from "./utils/locales";

const i18nBackendBaseUrl = (
	import.meta.env.VITE_I18N_BASE_URL ?? import.meta.env.BASE_URL
).replace(/\/+$/, "");

const rawForcedLocale = import.meta.env.VITE_FORCE_LOCALE?.trim() ?? "";
export const FORCED_LOCALE = rawForcedLocale
	? resolveSupportedLocale(rawForcedLocale)
	: null;

const preloadLanguages = FORCED_LOCALE ? [FORCED_LOCALE, "en"] : SUPPORTED_LOCALES;

const i18nInstance = i18n.use(Backend);

if (!FORCED_LOCALE) {
	i18nInstance.use(LanguageDetector);
}

i18nInstance
	.use(initReactI18next)
	.init({
		lng: FORCED_LOCALE ?? undefined,
		fallbackLng: ["en"],
		supportedLngs: SUPPORTED_LOCALES,
		nonExplicitSupportedLngs: true,
		// Load exactly the resolved locale's file (e.g. "es-419" or "pt-PT"),
		// not a region-stripped variant that may not exist as its own file.
		load: "currentOnly",
		defaultNS: "translation",
		ns: ["translation"],
		returnEmptyString: false,
		interpolation: {
			escapeValue: false,
		},
		...(FORCED_LOCALE
			? {}
			: {
					detection: {
						order: ["localStorage", "navigator"],
						caches: ["localStorage"],
					},
				}),
		backend: {
			loadPath: `${i18nBackendBaseUrl}/locales/{{lng}}/{{ns}}.json`,
		},
	})
	.then(() => {
		void i18n.loadLanguages(preloadLanguages);
	});

if (FORCED_LOCALE) {
	const lockedLocale = FORCED_LOCALE;
	const originalChangeLanguage = i18n.changeLanguage.bind(i18n);
	i18n.changeLanguage = ((_lng?: string, callback?: Parameters<typeof i18n.changeLanguage>[1]) =>
		originalChangeLanguage(lockedLocale, callback)) as typeof i18n.changeLanguage;
}

export default i18n;
