import { fetch as tauriFetch } from "@tauri-apps/plugin-http";
import { isTauriRuntime } from "./tauriWebSocket";

const THAI_SCRIPT_REGEX = /[\u0E00-\u0E7F]/;

export type TranslationTargetLang = "th" | "en";

export interface ThaiTranslationResult {
	translatedText: string;
	sourceLang: string;
	targetLang: TranslationTargetLang;
}

const translationCache = new Map<string, ThaiTranslationResult>();

export function containsThaiScript(text: string): boolean {
	return THAI_SCRIPT_REGEX.test(text);
}

export function getSmartTargetLanguage(text: string): TranslationTargetLang {
	return containsThaiScript(text) ? "en" : "th";
}

async function httpGetJson(url: string): Promise<unknown> {
	const fetcher = isTauriRuntime() ? tauriFetch : window.fetch;
	const response = await fetcher(url, { method: "GET" });
	if (!response.ok) {
		throw new Error(`Translation request failed (${response.status})`);
	}
	return response.json();
}

async function translateViaGoogleGtx(
	text: string,
	sourceLang: string,
	targetLang: TranslationTargetLang,
): Promise<ThaiTranslationResult> {
	const params = new URLSearchParams({
		client: "gtx",
		sl: sourceLang,
		tl: targetLang,
		dt: "t",
		q: text,
	});
	const data = (await httpGetJson(
		`https://translate.googleapis.com/translate_a/single?${params.toString()}`,
	)) as unknown[];

	const segments = Array.isArray(data?.[0]) ? (data[0] as unknown[][]) : [];
	const translatedText = segments
		.map((seg) => (typeof seg?.[0] === "string" ? seg[0] : ""))
		.join("")
		.trim();

	if (!translatedText) {
		throw new Error("Empty translation response");
	}

	const detected = typeof data?.[2] === "string" ? data[2] : sourceLang;
	return {
		translatedText,
		sourceLang: detected,
		targetLang,
	};
}

async function translateViaMyMemory(
	text: string,
	sourceLang: string,
	targetLang: TranslationTargetLang,
): Promise<ThaiTranslationResult> {
	const sl = sourceLang === "auto" ? (targetLang === "th" ? "en" : "th") : sourceLang;
	const params = new URLSearchParams({
		q: text,
		langpair: `${sl}|${targetLang}`,
	});
	const data = (await httpGetJson(
		`https://api.mymemory.translated.net/get?${params.toString()}`,
	)) as { responseData?: { translatedText?: string } };

	const translatedText = data?.responseData?.translatedText?.trim() ?? "";
	if (!translatedText) {
		throw new Error("Empty fallback translation response");
	}

	return {
		translatedText,
		sourceLang: sl,
		targetLang,
	};
}

export async function translateThaiText(
	text: string,
	explicitTarget?: TranslationTargetLang,
): Promise<ThaiTranslationResult> {
	const trimmed = text.trim();
	if (!trimmed) {
		throw new Error("Nothing to translate");
	}

	const targetLang = explicitTarget ?? getSmartTargetLanguage(trimmed);
	const sourceLang = containsThaiScript(trimmed) && targetLang === "en" ? "th" : "auto";
	const cacheKey = `${targetLang}:${trimmed}`;

	const cached = translationCache.get(cacheKey);
	if (cached) {
		return cached;
	}

	let result: ThaiTranslationResult;
	try {
		result = await translateViaGoogleGtx(trimmed, sourceLang, targetLang);
	} catch {
		result = await translateViaMyMemory(trimmed, sourceLang, targetLang);
	}

	translationCache.set(cacheKey, result);
	return result;
}
