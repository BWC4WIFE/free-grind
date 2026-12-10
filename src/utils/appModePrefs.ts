import { useCallback, useEffect, useState } from "react";

export interface AppModePrefs {
	/** Refresh Grid & Messages on explicit request / initial view load plus live WebSocket events, disabling periodic polling and background sync timers. */
	fastMode: boolean;
	/** Enable cross-account master.sqlite3 mirroring, startup sync, and merged cross-account reads/provenance/search. */
	masterArchiveEnabled: boolean;
}

export const DEFAULT_APP_MODE_PREFS: AppModePrefs = {
	fastMode: true,
	masterArchiveEnabled: false,
};

const STORAGE_KEY = "fg-app-mode-prefs";
const CHANGE_EVENT = "fg:app-mode-prefs-changed";

export function readAppModePrefs(): AppModePrefs {
	if (typeof window === "undefined") {
		return { ...DEFAULT_APP_MODE_PREFS };
	}
	try {
		const raw = window.localStorage.getItem(STORAGE_KEY);
		if (!raw) {
			return { ...DEFAULT_APP_MODE_PREFS };
		}
		const parsed = JSON.parse(raw) as Partial<AppModePrefs> | null;
		return {
			fastMode:
				typeof parsed?.fastMode === "boolean"
					? parsed.fastMode
					: DEFAULT_APP_MODE_PREFS.fastMode,
			masterArchiveEnabled:
				typeof parsed?.masterArchiveEnabled === "boolean"
					? parsed.masterArchiveEnabled
					: DEFAULT_APP_MODE_PREFS.masterArchiveEnabled,
		};
	} catch {
		return { ...DEFAULT_APP_MODE_PREFS };
	}
}

export function isFastModeEnabled(): boolean {
	return readAppModePrefs().fastMode;
}

export function isMasterArchiveEnabled(): boolean {
	return readAppModePrefs().masterArchiveEnabled;
}

export function writeAppModePrefs(next: AppModePrefs): void {
	if (typeof window === "undefined") return;
	try {
		window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
		window.dispatchEvent(new CustomEvent<AppModePrefs>(CHANGE_EVENT, { detail: next }));
	} catch {
		// Ignore localStorage quota/private mode errors.
	}
}

export function setAppModePref<K extends keyof AppModePrefs>(
	key: K,
	value: AppModePrefs[K],
): AppModePrefs {
	const updated: AppModePrefs = { ...readAppModePrefs(), [key]: value };
	writeAppModePrefs(updated);
	return updated;
}

export function resetAppModePrefs(): AppModePrefs {
	const defaults = { ...DEFAULT_APP_MODE_PREFS };
	writeAppModePrefs(defaults);
	return defaults;
}

export function useAppModePrefs() {
	const [prefs, setPrefsState] = useState<AppModePrefs>(() => readAppModePrefs());

	useEffect(() => {
		const sync = () => setPrefsState(readAppModePrefs());
		window.addEventListener(CHANGE_EVENT, sync);
		window.addEventListener("storage", sync);
		return () => {
			window.removeEventListener(CHANGE_EVENT, sync);
			window.removeEventListener("storage", sync);
		};
	}, []);

	const setPref = useCallback(
		<K extends keyof AppModePrefs>(key: K, value: AppModePrefs[K]) => {
			const updated = setAppModePref(key, value);
			setPrefsState(updated);
		},
		[],
	);

	const resetPrefs = useCallback(() => {
		const defaults = resetAppModePrefs();
		setPrefsState(defaults);
	}, []);

	return { prefs, setPref, resetPrefs };
}
