const isDev = import.meta.env.DEV;
const MAX_LOG_HISTORY = 150;
const MAX_CRASH_HISTORY = 10;
const MAX_LOG_STORAGE_CHARS = 48_000;
const MAX_CRASH_STORAGE_CHARS = 24_000;
const MAX_CRASH_TITLE_CHARS = 500;
const MAX_CRASH_DETAIL_CHARS = 6000;
const LOG_STORAGE_KEY = "fg-app-log-history-v1";
const CRASH_STORAGE_KEY = "fg-crash-history-v1";
const VERBOSE_DEBUG_STORAGE_KEY = "fg-verbose-debug-logs";
const DEBUG_HISTORY_CHANGED_EVENT = "fg:debug-history-changed";
const REDACTED = "[REDACTED]";

type AppLogLevel = "debug" | "info" | "warn" | "error";

export type AppLogEntry = {
	timestamp: string;
	level: AppLogLevel;
	args: unknown[];
};

export type CrashLogEntry = {
	id: string;
	timestamp: string;
	title: string;
	detail?: string;
};

let persistTimer: number | null = null;

const REDACT_KEY_PATTERN = /(token|authorization|auth|cookie|session|password|secret|api[_-]?key|jwt)/i;
const INLINE_SECRET_QUERY_PATTERN =
	/([?&](?:token|access_token|refresh_token|id_token|code|auth|secret|api_key|jwt|session|password)=)[^&\s"'`)]+/gi;
const INLINE_BEARER_PATTERN = /\bBearer\s+[A-Za-z0-9._\-+/=]+/gi;
const INLINE_JWT_PATTERN = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g;

function isLikelySensitiveString(value: string): boolean {
	const trimmed = value.trim();
	if (!trimmed) {
		return false;
	}

	const bearerLike = /^Bearer\s+[A-Za-z0-9._\-+/=]+$/i.test(trimmed);
	const jwtLike = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(trimmed);
	const longOpaque = /^[A-Za-z0-9+/_=-]{24,}$/.test(trimmed);

	return bearerLike || jwtLike || longOpaque;
}

function scrubStringSecrets(value: string): string {
	if (isLikelySensitiveString(value)) {
		return REDACTED;
	}
	return value
		.replace(INLINE_BEARER_PATTERN, `Bearer ${REDACTED}`)
		.replace(INLINE_JWT_PATTERN, REDACTED)
		.replace(INLINE_SECRET_QUERY_PATTERN, `$1${REDACTED}`);
}

function shouldRedactKey(key: string): boolean {
	return REDACT_KEY_PATTERN.test(key);
}

function redactUnknown(value: unknown, parentKey?: string, seen = new WeakSet()): unknown {
	if (parentKey && shouldRedactKey(parentKey)) {
		return REDACTED;
	}

	if (typeof value === "string") {
		return scrubStringSecrets(value);
	}

	if (
		typeof value === "number" ||
		typeof value === "boolean" ||
		value == null
	) {
		return value;
	}

	if (typeof value === "object") {
		// Prevent circular references
		if (seen.has(value as object)) {
			return "[Circular]";
		}
		seen.add(value as object);

		if (Array.isArray(value)) {
			return value.map((entry) => redactUnknown(entry, undefined, seen));
		}

		const output: Record<string, unknown> = {};
		for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
			output[key] = redactUnknown(nested, key, seen);
		}
		return output;
	}

	return String(value);
}

export function sanitizeDebugValue(value: unknown, parentKey?: string): unknown {
	return redactUnknown(value, parentKey);
}

function emitDebugHistoryChanged(): void {
	if (typeof window === "undefined") {
		return;
	}
	try {
		window.dispatchEvent(new Event(DEBUG_HISTORY_CHANGED_EVENT));
	} catch {
		// Ignore event dispatch failures during early shutdown/crash.
	}
}

function readStoredArray<T>(storageKey: string): T[] {
	if (typeof window === "undefined") {
		return [];
	}
	try {
		const raw = window.localStorage.getItem(storageKey);
		if (!raw) {
			return [];
		}
		const parsed = JSON.parse(raw);
		return Array.isArray(parsed) ? (parsed as T[]) : [];
	} catch {
		return [];
	}
}

function persistCappedTail<T>(storageKey: string, items: T[], maxItems: number, maxChars: number): void {
	if (typeof window === "undefined") {
		return;
	}
	try {
		const slice = items.slice(-maxItems);
		while (slice.length > 0 && JSON.stringify(slice).length > maxChars) {
			slice.shift();
		}
		if (slice.length === 0) {
			window.localStorage.removeItem(storageKey);
		} else {
			window.localStorage.setItem(storageKey, JSON.stringify(slice));
		}
	} catch {
		// Ignore storage quota / restricted WebView errors.
	}
}

const logHistory: AppLogEntry[] = readStoredArray<AppLogEntry>(LOG_STORAGE_KEY).slice(-MAX_LOG_HISTORY);
const crashHistory: CrashLogEntry[] = readStoredArray<CrashLogEntry>(CRASH_STORAGE_KEY).slice(-MAX_CRASH_HISTORY);

function flushLogPersistence(): void {
	if (persistTimer != null && typeof window !== "undefined") {
		window.clearTimeout(persistTimer);
		persistTimer = null;
	}
	persistCappedTail(LOG_STORAGE_KEY, logHistory, MAX_LOG_HISTORY, MAX_LOG_STORAGE_CHARS);
}

function scheduleLogPersistence(immediate: boolean): void {
	if (typeof window === "undefined") {
		return;
	}
	if (immediate) {
		flushLogPersistence();
		return;
	}
	if (persistTimer != null) {
		return;
	}
	persistTimer = window.setTimeout(() => {
		persistTimer = null;
		persistCappedTail(LOG_STORAGE_KEY, logHistory, MAX_LOG_HISTORY, MAX_LOG_STORAGE_CHARS);
	}, 1500);
}

export function isVerboseDebugCaptureEnabled(): boolean {
	if (typeof window === "undefined") {
		return false;
	}
	try {
		return window.localStorage.getItem(VERBOSE_DEBUG_STORAGE_KEY) === "1";
	} catch {
		return false;
	}
}

export function setVerboseDebugCaptureEnabled(enabled: boolean): void {
	if (typeof window === "undefined") {
		return;
	}
	try {
		if (enabled) {
			window.localStorage.setItem(VERBOSE_DEBUG_STORAGE_KEY, "1");
		} else {
			window.localStorage.removeItem(VERBOSE_DEBUG_STORAGE_KEY);
		}
		emitDebugHistoryChanged();
	} catch {
		// Ignore storage failures.
	}
}

// Host-object error types — DOMException (getUserMedia), GeolocationPositionError
// (navigator.geolocation), and similar — don't extend Error and carry their
// name/message/code on the prototype rather than as own enumerable properties,
// so redactUnknown's Object.entries() finds nothing and logs "{}". Duck-type
// instead of enumerating every such type individually.
function isErrorLike(
	value: unknown,
): value is { name?: string; message?: string; code?: number; stack?: string } {
	if (value instanceof Error) {
		return true;
	}
	if (typeof value !== "object" || value === null) {
		return false;
	}
	const candidate = value as { message?: unknown; name?: unknown; code?: unknown };
	return (
		typeof candidate.message === "string" &&
		(typeof candidate.name === "string" || typeof candidate.code === "number")
	);
}

function normalizeLogArg(value: unknown): unknown {
	if (isErrorLike(value)) {
		return {
			name: value.name,
			message: typeof value.message === "string" ? scrubStringSecrets(value.message) : value.message,
			...(typeof value.code === "number" ? { code: value.code } : {}),
			...(typeof value.stack === "string" && value.stack
				? { stack: scrubStringSecrets(value.stack) }
				: {}),
		};
	}

	return redactUnknown(value);
}

function shouldCaptureForHistory(level: AppLogLevel): boolean {
	if (isDev || isVerboseDebugCaptureEnabled()) {
		return true;
	}

	return level === "warn" || level === "error";
}

function pushLogEntry(level: AppLogLevel, args: unknown[]) {
	if (!shouldCaptureForHistory(level)) {
		return;
	}

	logHistory.push({
		timestamp: new Date().toISOString(),
		level,
		args: args.map(normalizeLogArg),
	});

	if (logHistory.length > MAX_LOG_HISTORY) {
		logHistory.splice(0, logHistory.length - MAX_LOG_HISTORY);
	}

	scheduleLogPersistence(level === "warn" || level === "error");
	emitDebugHistoryChanged();
}

function writeLog(level: AppLogLevel, args: unknown[]) {
	pushLogEntry(level, args);

	if ((level === "debug" || level === "info") && !isDev) {
		return;
	}

	const processedArgs = args.map((arg) => {
		if (typeof arg === "object" && arg !== null) {
			try {
				return JSON.stringify(normalizeLogArg(arg));
			} catch {
				return String(arg);
			}
		}
		return arg;
	});

	const writer =
		level === "debug"
			? console.debug
			: level === "info"
				? console.info
				: level === "warn"
					? console.warn
					: console.error;

	writer(...processedArgs);
}

export function getRecentAppLogs(limit = MAX_LOG_HISTORY): AppLogEntry[] {
	if (limit <= 0) {
		return [];
	}

	return logHistory.slice(-limit);
}

export function recordCrashEvent(title: string, detail?: string): CrashLogEntry {
	const safeTitle = scrubStringSecrets(title).slice(0, MAX_CRASH_TITLE_CHARS);
	const safeDetail = detail
		? scrubStringSecrets(detail).slice(0, MAX_CRASH_DETAIL_CHARS)
		: undefined;
	const now = Date.now();
	const last = crashHistory[crashHistory.length - 1];

	if (
		last &&
		last.title === safeTitle &&
		last.detail === safeDetail &&
		now - Date.parse(last.timestamp) < 5000
	) {
		return last;
	}

	const entry: CrashLogEntry = {
		id: `${now}-${Math.random().toString(36).slice(2, 8)}`,
		timestamp: new Date(now).toISOString(),
		title: safeTitle,
		...(safeDetail ? { detail: safeDetail } : {}),
	};

	crashHistory.push(entry);
	if (crashHistory.length > MAX_CRASH_HISTORY) {
		crashHistory.splice(0, crashHistory.length - MAX_CRASH_HISTORY);
	}

	persistCappedTail(CRASH_STORAGE_KEY, crashHistory, MAX_CRASH_HISTORY, MAX_CRASH_STORAGE_CHARS);

	// Also append to persisted app log history without risking recursive console errors.
	logHistory.push({
		timestamp: entry.timestamp,
		level: "error",
		args: [safeTitle, ...(safeDetail ? [safeDetail] : [])],
	});
	if (logHistory.length > MAX_LOG_HISTORY) {
		logHistory.splice(0, logHistory.length - MAX_LOG_HISTORY);
	}
	flushLogPersistence();
	emitDebugHistoryChanged();

	return entry;
}

export function getCrashHistory(limit = MAX_CRASH_HISTORY): CrashLogEntry[] {
	if (limit <= 0) {
		return [];
	}

	return crashHistory.slice(-limit);
}

export function clearCrashHistory(): void {
	crashHistory.splice(0, crashHistory.length);
	if (typeof window !== "undefined") {
		try {
			window.localStorage.removeItem(CRASH_STORAGE_KEY);
		} catch {
			// Ignore storage errors.
		}
	}
	emitDebugHistoryChanged();
}

export function clearDebugLogs(): void {
	logHistory.splice(0, logHistory.length);
	flushLogPersistence();
	emitDebugHistoryChanged();
}

export function clearAllSavedDiagnostics(): void {
	clearCrashHistory();
	clearDebugLogs();
}

export function subscribeDebugHistory(listener: () => void): () => void {
	if (typeof window === "undefined") {
		return () => {};
	}
	window.addEventListener(DEBUG_HISTORY_CHANGED_EVENT, listener);
	return () => {
		window.removeEventListener(DEBUG_HISTORY_CHANGED_EVENT, listener);
	};
}

export const appLog = {
	debug: (...args: unknown[]) => {
		writeLog("debug", args);
	},
	info: (...args: unknown[]) => {
		writeLog("info", args);
	},
	warn: (...args: unknown[]) => {
		writeLog("warn", args);
	},
	error: (...args: unknown[]) => {
		writeLog("error", args);
	},
};