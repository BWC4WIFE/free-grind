/// <reference types="vite/client" />

interface ImportMetaEnv {
	readonly VITE_APP_VERSION: string;
	readonly VITE_I18N_BASE_URL?: string;
	readonly VITE_FORCE_LOCALE?: string;
}

interface ImportMeta {
	readonly env: ImportMetaEnv;
}
