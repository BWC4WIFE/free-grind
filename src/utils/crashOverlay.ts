import {
	copyDebugBundleToClipboard,
	describeSavedDiagnosticLocation,
	openGitHubIssueReport,
	saveDebugBundleFile,
} from "./issueTelemetry";
import { recordCrashEvent, type CrashLogEntry } from "./logger";

/**
 * Renders fatal errors directly into the DOM via vanilla JS so they remain visible
 * even if React itself has crashed and got destroyed (black screen), tho this works 50/50
 */

let overlayEl: HTMLDivElement | null = null;
let statusEl: HTMLDivElement | null = null;
let latestCrashEntry: CrashLogEntry | null = null;
const seenMessages = new Set<string>();

type TauriEventInternals = {
	unregisterListener?: ((event: string, eventId: number) => unknown) & {
		__fgSafeUnlisten?: boolean;
	};
	__fgSafeUnlisten?: boolean;
};

function errorText(value: unknown): string {
	if (value == null) {
		return "";
	}
	if (typeof value === "string") {
		return value;
	}
	if (value instanceof Error) {
		return `${value.message}\n${value.stack ?? ""}`;
	}
	// WebKit TypeErrors from Tauri's injected user-script can fail `instanceof Error`.
	try {
		const maybe = value as { message?: unknown; stack?: unknown };
		return `${String(maybe.message ?? value)}\n${String(maybe.stack ?? "")}`;
	} catch {
		return String(value);
	}
}

function isBenignTauriUnlistenError(text: string): boolean {
	return (
		text.includes("listeners[eventId]") ||
		text.includes("handlerId") ||
		text.includes("unregisterListener")
	);
}

function buildFallbackCrashPayload(crash: CrashLogEntry | null): string {
	return JSON.stringify(
		{
			collectedAt: new Date().toISOString(),
			userAgent: typeof navigator !== "undefined" ? navigator.userAgent : "unknown",
			crash,
			capturedMessages: Array.from(seenMessages),
		},
		null,
		2,
	);
}

export async function copyCrashDiagnostics(crash?: CrashLogEntry | null): Promise<string> {
	const targetCrash = crash ?? latestCrashEntry;
	try {
		const { copied, bundle } = await copyDebugBundleToClipboard();
		if (copied) {
			return `Copied debug bundle (${bundle.crashCount} crashes, ${bundle.logCount} logs, ${bundle.apiErrorCount} API errors).`;
		}
	} catch {
		// Fall back to direct clipboard write below.
	}

	const fallbackText = buildFallbackCrashPayload(targetCrash);
	try {
		await navigator.clipboard.writeText(fallbackText);
		return "Copied crash summary to clipboard.";
	} catch {
		return "Could not access clipboard automatically.";
	}
}

export async function saveCrashDiagnostics(crash?: CrashLogEntry | null): Promise<string> {
	const targetCrash = crash ?? latestCrashEntry;
	try {
		const { saved } = await saveDebugBundleFile({ prefix: "free-grind-crash" });
		return describeSavedDiagnosticLocation(saved);
	} catch {
		try {
			const fileName = `free-grind-crash-${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}.json`;
			const blob = new Blob([buildFallbackCrashPayload(targetCrash)], {
				type: "application/json",
			});
			const url = URL.createObjectURL(blob);
			const link = document.createElement("a");
			link.href = url;
			link.download = fileName;
			document.body.appendChild(link);
			link.click();
			document.body.removeChild(link);
			URL.revokeObjectURL(url);
			return `Saved crash file: ${fileName}`;
		} catch {
			return "Failed to save debug file.";
		}
	}
}

export async function reportCrashOnGitHub(crash?: CrashLogEntry | null): Promise<string> {
	const targetCrash = crash ?? latestCrashEntry;
	try {
		const result = await openGitHubIssueReport({
			kind: "BUG",
			crash: targetCrash,
			includeAppInfo: true,
			includeDiagnostics: true,
		});
		return result.clipboardCopied
			? "Opened GitHub Issues (full debug bundle copied to clipboard)."
			: "Opened GitHub Issues.";
	} catch {
		const title = encodeURIComponent(
			targetCrash ? `[Crash] ${targetCrash.title.slice(0, 100)}` : "App crash",
		);
		const body = encodeURIComponent(
			targetCrash
				? `### Crash\n\`\`\`\n${targetCrash.title}\n${(targetCrash.detail ?? "").slice(0, 1500)}\n\`\`\``
				: "### Crash\n(See attached diagnostics)",
		);
		const url = `https://github.com/BWC4WIFE/free-grind/issues/new?labels=bug&title=${title}&body=${body}`;
		window.open(url, "_blank", "noopener,noreferrer");
		return "Opened GitHub Issues.";
	}
}

function createOverlayButton(
	label: string,
	onClick: () => void,
	accent = false,
): HTMLButtonElement {
	const btn = document.createElement("button");
	btn.type = "button";
	btn.textContent = label;
	btn.style.padding = "8px 12px";
	btn.style.font = "inherit";
	btn.style.color = "#fff";
	btn.style.cursor = "pointer";
	btn.style.background = accent ? "rgba(255, 107, 107, 0.3)" : "rgba(255,255,255,0.15)";
	btn.style.border = accent
		? "1px solid rgba(255, 107, 107, 0.65)"
		: "1px solid rgba(255,255,255,0.35)";
	btn.style.borderRadius = "8px";
	btn.addEventListener("click", onClick);
	return btn;
}

function ensureOverlay(): HTMLDivElement {
	if (overlayEl) return overlayEl;

	const el = document.createElement("div");
	el.id = "crash-overlay";
	el.style.position = "fixed";
	el.style.inset = "0";
	el.style.zIndex = "2147483647";
	el.style.background = "rgba(20, 0, 0, 0.95)";
	el.style.color = "#fff";
	el.style.fontFamily = "monospace";
	el.style.fontSize = "12px";
	el.style.lineHeight = "1.4";
	el.style.padding = "calc(env(safe-area-inset-top, 0px) + 16px) 12px calc(env(safe-area-inset-bottom, 0px) + 16px) 12px";
	el.style.overflow = "auto";
	el.style.whiteSpace = "pre-wrap";
	el.style.wordBreak = "break-word";
	el.style.pointerEvents = "auto";

	const toolbar = document.createElement("div");
	toolbar.style.display = "flex";
	toolbar.style.flexWrap = "wrap";
	toolbar.style.gap = "8px";
	toolbar.style.marginBottom = "12px";

	const setStatus = (message: string) => {
		if (!statusEl) return;
		statusEl.textContent = message;
		statusEl.style.display = message ? "block" : "none";
	};

	toolbar.appendChild(
		createOverlayButton("Copy Error & Logs", () => {
			void copyCrashDiagnostics().then(setStatus);
		}),
	);
	toolbar.appendChild(
		createOverlayButton("Save Debug File", () => {
			void saveCrashDiagnostics().then(setStatus);
		}),
	);
	toolbar.appendChild(
		createOverlayButton(
			"Report on GitHub",
			() => {
				void reportCrashOnGitHub().then(setStatus);
			},
			true,
		),
	);
	toolbar.appendChild(
		createOverlayButton("Reload App", () => {
			window.location.reload();
		}),
	);
	toolbar.appendChild(
		createOverlayButton("Dismiss", () => {
			el.remove();
			overlayEl = null;
			statusEl = null;
			seenMessages.clear();
		}),
	);
	el.appendChild(toolbar);

	const status = document.createElement("div");
	status.style.display = "none";
	status.style.marginBottom = "12px";
	status.style.padding = "8px 10px";
	status.style.borderRadius = "8px";
	status.style.background = "rgba(255,255,255,0.1)";
	status.style.border = "1px solid rgba(255,255,255,0.22)";
	el.appendChild(status);
	statusEl = status;

	document.body.appendChild(el);
	overlayEl = el;
	return el;
}

export function showCrashOverlay(title: string, detail?: string) {
	const key = `${title}\n${detail ?? ""}`;
	if (seenMessages.has(key)) return;
	seenMessages.add(key);

	try {
		latestCrashEntry = recordCrashEvent(title, detail);
	} catch {
		// Never let crash persistence break rendering the error overlay.
	}

	const el = ensureOverlay();

	const block = document.createElement("div");
	block.style.marginBottom = "12px";
	block.style.paddingBottom = "12px";
	block.style.borderBottom = "1px solid rgba(255,255,255,0.2)";

	const titleEl = document.createElement("div");
	titleEl.style.fontWeight = "bold";
	titleEl.style.color = "#ff6b6b";
	titleEl.textContent = title;
	block.appendChild(titleEl);

	if (detail) {
		const detailEl = document.createElement("div");
		detailEl.style.marginTop = "4px";
		detailEl.style.opacity = "0.85";
		detailEl.textContent = detail;
		block.appendChild(detailEl);
	}

	el.appendChild(block);
}

function swallowBenignUnlistenError(error: unknown): boolean {
	return isBenignTauriUnlistenError(errorText(error));
}

function patchTauriEventUnlisten(): boolean {
	const internals = (
		window as Window & { __TAURI_EVENT_PLUGIN_INTERNALS__?: TauriEventInternals }
	).__TAURI_EVENT_PLUGIN_INTERNALS__;
	if (!internals || typeof internals.unregisterListener !== "function") {
		return false;
	}
	if (internals.__fgSafeUnlisten) {
		return true;
	}
	const original = internals.unregisterListener.bind(internals);
	internals.unregisterListener = (event: string, eventId: number) => {
		try {
			const result: unknown = original(event, eventId);
			if (result != null && typeof (result as Promise<unknown>).then === "function") {
				return Promise.resolve(result).catch((error) => {
					if (!swallowBenignUnlistenError(error)) {
						throw error;
					}
				});
			}
			return result;
		} catch (error) {
			if (!swallowBenignUnlistenError(error)) {
				throw error;
			}
			return undefined;
		}
	};
	internals.__fgSafeUnlisten = true;
	return true;
}

export function installGlobalCrashHandlers() {
	if (typeof window === "undefined") return;

	if (!patchTauriEventUnlisten()) {
		let attempts = 0;
		const timer = window.setInterval(() => {
			attempts += 1;
			if (patchTauriEventUnlisten() || attempts > 200) {
				window.clearInterval(timer);
			}
		}, 10);
	}

	window.addEventListener("error", (event) => {
		const text = `${event.message ?? ""}\n${errorText(event.error)}`;
		if (isBenignTauriUnlistenError(text)) {
			event.preventDefault();
			return;
		}
		showCrashOverlay(
			`Uncaught error: ${event.message}`,
			event.error?.stack ?? `${event.filename}:${event.lineno}:${event.colno}`,
		);
	});

	window.addEventListener(
		"unhandledrejection",
		(event) => {
			const reason = event.reason;
			const text = errorText(reason);
			if (isBenignTauriUnlistenError(text)) {
				event.preventDefault();
				return;
			}
			const message = reason instanceof Error ? reason.message : String(reason);
			const stack = reason instanceof Error ? reason.stack : undefined;
			showCrashOverlay(`Unhandled rejection: ${message}`, stack);
		},
		true,
	);
}
