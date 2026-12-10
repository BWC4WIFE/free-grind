import { isTauri } from "@tauri-apps/api/core";
import { BaseDirectory, mkdir, writeFile as writeFsFile } from "@tauri-apps/plugin-fs";
import { openUrl } from "@tauri-apps/plugin-opener";
import { platform } from "@tauri-apps/plugin-os";
import copyToClipboard from "copy-to-clipboard";
import { AndroidFs, AndroidPublicGeneralPurposeDir } from "tauri-plugin-android-fs-api";
import { getApiTraceEntries } from "../services/apiTrace";
import { getCurrentHotswapChannel } from "../services/hotswap";
import {
	getCrashHistory,
	getRecentAppLogs,
	sanitizeDebugValue,
	type AppLogEntry,
	type CrashLogEntry,
} from "./logger";

const ISSUE_LOG_LIMIT = 150;
const ISSUE_CRASH_LIMIT = 10;
const ISSUE_API_ERROR_LIMIT = 30;
const MAX_GITHUB_ISSUE_URL_LENGTH = 6000;

export const GITHUB_REPO_OWNER = "BWC4WIFE";
export const GITHUB_REPO_NAME = "free-grind";
export const GITHUB_REPO_URL = `https://github.com/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}`;
export const GITHUB_ISSUES_URL = `${GITHUB_REPO_URL}/issues`;
export const GITHUB_NEW_ISSUE_URL = `${GITHUB_REPO_URL}/issues/new`;

export type SanitizedApiErrorTrace = {
	timestamp: string;
	kind: "rest" | "command";
	method: string;
	path: unknown;
	status: number | null;
	durationMs: number;
	error: unknown;
	requestBody: unknown;
	responseBody: unknown;
};

export type DebugBundle = {
	schemaVersion: 1;
	collectedAt: string;
	runtime: "tauri" | "web";
	platform: string;
	appVersion?: string;
	otaChannel?: string;
	locale: string;
	timezone: string;
	userAgent: string;
	crashCount: number;
	crashes: CrashLogEntry[];
	logCount: number;
	logs: AppLogEntry[];
	apiErrorCount: number;
	apiErrors: SanitizedApiErrorTrace[];
};

export type SavedDiagnosticLocation =
	| "android-downloads"
	| "ios-files"
	| "desktop-downloads"
	| "browser-download";

export type SavedDiagnosticResult = {
	location: SavedDiagnosticLocation;
	fileName: string;
	relativePath: string;
};

export function detectClientPlatform(): string {
	const ua = navigator.userAgent.toLowerCase();
	const nav = navigator as Navigator & {
		userAgentData?: { platform?: string };
	};
	const uaDataPlatform =
		typeof nav.userAgentData?.platform === "string"
			? nav.userAgentData.platform.toLowerCase()
			: "";
	const base = uaDataPlatform || ua;

	let os = "web";
	if (base.includes("android")) {
		os = "android";
	} else if (base.includes("iphone") || base.includes("ipad") || base.includes("ios")) {
		os = "ios";
	} else if (base.includes("mac")) {
		os = "macos";
	} else if (base.includes("win")) {
		os = "windows";
	} else if (base.includes("linux")) {
		os = "linux";
	}

	const isTauriRuntime =
		typeof window !== "undefined" &&
		Boolean((window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__);

	return `${os}-${isTauriRuntime ? "tauri" : "web"}`;
}

export function getIssueAppInfo(): {
	appVersion: string;
	platform: string;
	otaChannel: string;
} {
	return {
		appVersion: import.meta.env.VITE_APP_VERSION || "unknown",
		platform: detectClientPlatform(),
		otaChannel: getCurrentHotswapChannel(),
	};
}

function detectTauriOs(): string {
	if (!isTauri()) {
		return "web";
	}
	try {
		return platform();
	} catch {
		return detectClientPlatform().split("-")[0] || "web";
	}
}

function sanitizeTracePreview(raw: string | null): unknown {
	if (!raw) {
		return null;
	}
	try {
		return sanitizeDebugValue(JSON.parse(raw));
	} catch {
		return sanitizeDebugValue(raw);
	}
}

export function getSanitizedFailedApiTraces(limit = ISSUE_API_ERROR_LIMIT): SanitizedApiErrorTrace[] {
	if (limit <= 0) {
		return [];
	}

	return getApiTraceEntries()
		.filter((entry) => !entry.success || (entry.status != null && entry.status >= 400))
		.slice(0, limit)
		.map((entry) => ({
			timestamp: new Date(entry.timestamp).toISOString(),
			kind: entry.kind,
			method: entry.method,
			path: sanitizeDebugValue(entry.path),
			status: entry.status,
			durationMs: entry.durationMs,
			error: sanitizeTracePreview(entry.error),
			requestBody: sanitizeTracePreview(entry.requestBody),
			responseBody: sanitizeTracePreview(entry.responseBody),
		}));
}

export function getDiagnosticsSummary(): {
	crashCount: number;
	logCount: number;
	apiErrorCount: number;
} {
	return {
		crashCount: getCrashHistory(ISSUE_CRASH_LIMIT).length,
		logCount: getRecentAppLogs(ISSUE_LOG_LIMIT).length,
		apiErrorCount: getSanitizedFailedApiTraces(ISSUE_API_ERROR_LIMIT).length,
	};
}

export function collectDebugBundle(options?: {
	includeAppInfo?: boolean;
	crashLimit?: number;
	logLimit?: number;
	apiErrorLimit?: number;
}): DebugBundle {
	const includeAppInfo = options?.includeAppInfo ?? true;
	const crashes = getCrashHistory(options?.crashLimit ?? ISSUE_CRASH_LIMIT);
	const logs = getRecentAppLogs(options?.logLimit ?? ISSUE_LOG_LIMIT);
	const apiErrors = getSanitizedFailedApiTraces(options?.apiErrorLimit ?? ISSUE_API_ERROR_LIMIT);
	const appInfo = includeAppInfo ? getIssueAppInfo() : null;
	const runtime: "tauri" | "web" =
		typeof window !== "undefined" &&
		Boolean((window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__)
			? "tauri"
			: "web";

	return {
		schemaVersion: 1,
		collectedAt: new Date().toISOString(),
		runtime,
		platform: detectClientPlatform(),
		...(appInfo
			? {
					appVersion: appInfo.appVersion,
					otaChannel: appInfo.otaChannel,
				}
			: {}),
		locale: navigator.language,
		timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
		userAgent: navigator.userAgent,
		crashCount: crashes.length,
		crashes,
		logCount: logs.length,
		logs,
		apiErrorCount: apiErrors.length,
		apiErrors,
	};
}

export async function collectIssueLogs(): Promise<Record<string, unknown>> {
	return collectDebugBundle() as unknown as Record<string, unknown>;
}

export function buildDebugFileName(prefix = "free-grind-debug"): string {
	const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
	return `${prefix}-${stamp}.json`;
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
	if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
		try {
			await navigator.clipboard.writeText(text);
			return true;
		} catch {
			// Fall back to execCommand-based copy-to-clipboard for restricted WebViews.
		}
	}
	try {
		return copyToClipboard(text, { format: "text/plain" });
	} catch {
		return false;
	}
}

function triggerBrowserDownload(fileName: string, content: string, mimeType: string): void {
	const blob = new Blob([content], { type: mimeType });
	const url = URL.createObjectURL(blob);
	const link = document.createElement("a");
	link.href = url;
	link.download = fileName;
	document.body.appendChild(link);
	link.click();
	document.body.removeChild(link);
	URL.revokeObjectURL(url);
}

export async function saveDiagnosticFile(
	fileName: string,
	content: string,
	mimeType = "application/json",
): Promise<SavedDiagnosticResult> {
	const relativePath = `FreeGrind/${fileName}`;
	const bytes = new TextEncoder().encode(content);
	const os = detectTauriOs();

	if (isTauri() && os === "android") {
		const uri = await AndroidFs.createNewPublicFile(
			AndroidPublicGeneralPurposeDir.Download,
			relativePath,
			mimeType,
			{ isPending: true },
		);
		try {
			const writable = await AndroidFs.openWriteFileStream(uri);
			const writer = writable.getWriter();
			try {
				await writer.write(bytes);
				await writer.close();
			} catch (error) {
				await writer.abort(error).catch(() => {});
				throw error;
			}
			await AndroidFs.setPublicFilePending(uri, false);
			await AndroidFs.scanPublicFile(uri);
		} catch (error) {
			await AndroidFs.removeFile(uri).catch(() => {});
			throw error;
		}
		return {
			location: "android-downloads",
			fileName,
			relativePath,
		};
	}

	if (isTauri() && os === "ios") {
		await mkdir("FreeGrind", { baseDir: BaseDirectory.Document, recursive: true });
		await writeFsFile(relativePath, bytes, { baseDir: BaseDirectory.Document });
		return {
			location: "ios-files",
			fileName,
			relativePath,
		};
	}

	if (isTauri()) {
		try {
			await mkdir("FreeGrind", { baseDir: BaseDirectory.Download, recursive: true });
			await writeFsFile(relativePath, bytes, { baseDir: BaseDirectory.Download });
			return {
				location: "desktop-downloads",
				fileName,
				relativePath,
			};
		} catch {
			// Fall back to WebView download if Tauri FS capability is unavailable.
		}
	}

	triggerBrowserDownload(fileName, content, mimeType);
	return {
		location: "browser-download",
		fileName,
		relativePath: fileName,
	};
}

export function describeSavedDiagnosticLocation(saved: SavedDiagnosticResult): string {
	switch (saved.location) {
		case "android-downloads":
			return `Saved debug file to Downloads/${saved.relativePath}`;
		case "ios-files":
			return `Saved debug file to Files → Free Grind (${saved.fileName})`;
		case "desktop-downloads":
			return `Saved debug file to Downloads/${saved.relativePath}`;
		default:
			return `Downloaded ${saved.fileName}`;
	}
}

export async function saveDebugBundleFile(
	options?: { prefix?: string; bundle?: DebugBundle },
): Promise<{ saved: SavedDiagnosticResult; bundle: DebugBundle }> {
	const bundle = options?.bundle ?? collectDebugBundle();
	const content = JSON.stringify(bundle, null, 2);
	const fileName = buildDebugFileName(options?.prefix);
	const saved = await saveDiagnosticFile(fileName, content, "application/json");
	return { saved, bundle };
}

export async function copyDebugBundleToClipboard(
	bundle?: DebugBundle,
): Promise<{ copied: boolean; bundle: DebugBundle }> {
	const target = bundle ?? collectDebugBundle();
	const copied = await copyTextToClipboard(JSON.stringify(target, null, 2));
	return { copied, bundle: target };
}

export async function openExternalUrl(url: string): Promise<void> {
	if (isTauri()) {
		try {
			await openUrl(url);
			return;
		} catch {
			// Fall back to window.open below.
		}
	}
	window.open(url, "_blank", "noopener,noreferrer");
}

function buildCompactUrlBody(
	headerSections: string[],
	diagnosticsText: string | null,
	label: string,
	title: string,
): { url: string; wasTruncated: boolean } {
	const buildUrl = (bodyText: string) => {
		const params = new URLSearchParams();
		if (title.trim()) {
			params.set("title", title.trim());
		}
		if (label) {
			params.set("labels", label);
		}
		params.set("body", bodyText);
		return `${GITHUB_NEW_ISSUE_URL}?${params.toString()}`;
	};

	const baseBody = headerSections.join("\n\n");
	if (!diagnosticsText) {
		return { url: buildUrl(baseBody), wasTruncated: false };
	}

	const wrapDiagnostics = (snippet: string, truncated: boolean) => {
		const note = truncated
			? "\n_Full debug bundle was copied to your clipboard (or use Save Debug File in-app) because GitHub URL length is limited._\n"
			: "";
		return `${baseBody}\n\n<details>\n<summary>Diagnostics (crashes, redacted logs & failed API requests)</summary>${note}\n\`\`\`json\n${snippet}\n\`\`\`\n</details>`;
	};

	const fullUrl = buildUrl(wrapDiagnostics(diagnosticsText, false));
	if (fullUrl.length <= MAX_GITHUB_ISSUE_URL_LENGTH) {
		return { url: fullUrl, wasTruncated: false };
	}

	// Binary search the largest diagnostics prefix that keeps the encoded GitHub URL within bounds.
	let low = 0;
	let high = diagnosticsText.length;
	let bestSnippet = "";
	while (low <= high) {
		const mid = Math.floor((low + high) / 2);
		const candidate = wrapDiagnostics(`${diagnosticsText.slice(0, mid)}\n... (truncated)`, true);
		if (buildUrl(candidate).length <= MAX_GITHUB_ISSUE_URL_LENGTH) {
			bestSnippet = `${diagnosticsText.slice(0, mid)}\n... (truncated)`;
			low = mid + 1;
		} else {
			high = mid - 1;
		}
	}

	if (!bestSnippet) {
		const noteOnly = `${baseBody}\n\n_Diagnostics omitted from URL due to length — paste the copied JSON debug bundle or attach your saved debug file here._`;
		return { url: buildUrl(noteOnly), wasTruncated: true };
	}

	return { url: buildUrl(wrapDiagnostics(bestSnippet, true)), wasTruncated: true };
}

export async function openGitHubIssueReport(input: {
	kind?: "BUG" | "FEATURE";
	title?: string;
	description?: string;
	reporterName?: string;
	reporterContact?: string;
	includeAppInfo?: boolean;
	includeDiagnostics?: boolean;
	crash?: CrashLogEntry | null;
	debugBundle?: DebugBundle | null;
}): Promise<{ url: string; clipboardCopied: boolean; wasTruncated: boolean }> {
	const kind = input.kind ?? "BUG";
	const label = kind === "FEATURE" ? "enhancement" : "bug";
	const includeAppInfo = input.includeAppInfo ?? true;
	const includeDiagnostics = input.includeDiagnostics ?? true;
	const title =
		input.title?.trim() ||
		(input.crash ? `[Crash] ${input.crash.title.slice(0, 100)}` : "");

	const sections: string[] = [];
	if (input.description?.trim()) {
		sections.push(`### Description\n${input.description.trim()}`);
	}

	if (input.crash) {
		const stackBlock = input.crash.detail
			? `\n\`\`\`\n${input.crash.detail.slice(0, 1500)}\n\`\`\``
			: "";
		sections.push(`### Crash Summary\n- Time: ${input.crash.timestamp}\n- Error: ${input.crash.title}${stackBlock}`);
	}

	if (includeAppInfo) {
		const appInfo = getIssueAppInfo();
		sections.push(
			`### Environment\n- App Version: \`${appInfo.appVersion}\`\n- Platform: \`${appInfo.platform}\`\n- OTA Channel: \`${appInfo.otaChannel}\``,
		);
	}

	const reporterParts = [
		input.reporterName?.trim() ? `Name: ${input.reporterName.trim()}` : "",
		input.reporterContact?.trim() ? `Contact: ${input.reporterContact.trim()}` : "",
	].filter(Boolean);
	if (reporterParts.length > 0) {
		sections.push(`### Reporter\n${reporterParts.join("\n")}`);
	}

	let bundle: DebugBundle | null = null;
	let clipboardCopied = false;
	let compactDiagnostics: string | null = null;
	if (includeDiagnostics) {
		bundle =
			input.debugBundle ??
			collectDebugBundle({
				includeAppInfo,
				crashLimit: 5,
				logLimit: 60,
				apiErrorLimit: 15,
			});
		const fullJson = JSON.stringify(bundle, null, 2);
		clipboardCopied = await copyTextToClipboard(fullJson);
		compactDiagnostics = JSON.stringify({
			appVersion: bundle.appVersion,
			platform: bundle.platform,
			otaChannel: bundle.otaChannel,
			crashes: bundle.crashes.slice(-3),
			logs: bundle.logs.slice(-25),
			apiErrors: bundle.apiErrors.slice(0, 10),
		});
	}

	const { url, wasTruncated } = buildCompactUrlBody(
		sections,
		compactDiagnostics,
		label,
		title,
	);
	await openExternalUrl(url);
	return { url, clipboardCopied, wasTruncated };
}