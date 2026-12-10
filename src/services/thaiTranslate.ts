import { invoke } from "@tauri-apps/api/core";
import { isTauriRuntime } from "./tauriWebSocket";

const THAI_SCRIPT_REGEX = /[\u0E00-\u0E7F]/;
export const GEMINI_API_KEY_STORAGE_KEY = "fg-gemini-api-key";

export type TranslationTargetLang = "th" | "en";

export interface ThaiTranslationResult {
	translatedText: string;
	sourceLang: string;
	targetLang: TranslationTargetLang;
	provider?: string;
}

const translationCache = new Map<string, ThaiTranslationResult>();

export function containsThaiScript(text: string): boolean {
	return THAI_SCRIPT_REGEX.test(text);
}

export function getSmartTargetLanguage(text: string): TranslationTargetLang {
	return containsThaiScript(text) ? "en" : "th";
}

export function getGeminiApiKey(): string {
	try {
		return localStorage.getItem(GEMINI_API_KEY_STORAGE_KEY)?.trim() ?? "";
	} catch {
		return "";
	}
}

export function setGeminiApiKey(apiKey: string): void {
	try {
		const trimmed = apiKey.trim();
		if (trimmed) {
			localStorage.setItem(GEMINI_API_KEY_STORAGE_KEY, trimmed);
		} else {
			localStorage.removeItem(GEMINI_API_KEY_STORAGE_KEY);
		}
	} catch {
		// Ignore storage errors in restricted contexts
	}
}

async function fetchJson(url: string, init?: RequestInit): Promise<unknown> {
	const response = await window.fetch(url, init);
	if (!response.ok) {
		throw new Error(`Translation request failed (${response.status})`);
	}
	return response.json();
}

async function translateViaBrowserGemini(
	text: string,
	targetLang: TranslationTargetLang,
	apiKey: string,
): Promise<ThaiTranslationResult> {
	const targetName = targetLang === "th" ? "Thai" : "English";
	const prompt = `Translate the following chat message naturally and conversationally into ${targetName}. Preserve tone, slang, emojis, and line breaks. Output ONLY the translated text with no quotes or explanation:\n\n${text}`;
	const data = (await fetchJson(
		`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
		{
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				contents: [{ parts: [{ text: prompt }] }],
				generationConfig: { temperature: 0.2 },
			}),
		},
	)) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };

	const translatedText =
		data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ?? "";
	if (!translatedText) {
		throw new Error("Empty Gemini translation response");
	}
	return { translatedText, sourceLang: "auto", targetLang, provider: "gemini" };
}

async function translateViaBrowserGoogle(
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
	const data = (await fetchJson(
		`https://translate.googleapis.com/translate_a/single?${params.toString()}`,
	)) as unknown[];
	const segments = Array.isArray(data?.[0]) ? (data[0] as unknown[][]) : [];
	const translatedText = segments
		.map((seg) => (typeof seg?.[0] === "string" ? seg[0] : ""))
		.join("")
		.trim();
	if (!translatedText) {
		throw new Error("Empty Google translation response");
	}
	const detected = typeof data?.[2] === "string" ? data[2] : sourceLang;
	return { translatedText, sourceLang: detected, targetLang, provider: "google" };
}

async function translateViaBrowserMyMemory(
	text: string,
	sourceLang: string,
	targetLang: TranslationTargetLang,
): Promise<ThaiTranslationResult> {
	const sl = sourceLang === "auto" ? (targetLang === "th" ? "en" : "th") : sourceLang;
	const params = new URLSearchParams({
		q: text,
		langpair: `${sl}|${targetLang}`,
	});
	const data = (await fetchJson(
		`https://api.mymemory.translated.net/get?${params.toString()}`,
	)) as { responseData?: { translatedText?: string } };
	const translatedText = data?.responseData?.translatedText?.trim() ?? "";
	if (!translatedText) {
		throw new Error("Empty fallback translation response");
	}
	return { translatedText, sourceLang: sl, targetLang, provider: "mymemory" };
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
	const geminiKey = getGeminiApiKey();
	const cacheKey = `${geminiKey ? "gemini" : "std"}:${targetLang}:${trimmed}`;

	const cached = translationCache.get(cacheKey);
	if (cached) {
		return cached;
	}

	let result: ThaiTranslationResult;
	if (isTauriRuntime()) {
		result = await invoke<ThaiTranslationResult>("translate_text", {
			text: trimmed,
			targetLang,
			sourceLang,
			geminiApiKey: geminiKey || null,
		});
	} else {
		if (geminiKey) {
			try {
				result = await translateViaBrowserGemini(trimmed, targetLang, geminiKey);
				translationCache.set(cacheKey, result);
				return result;
			} catch {
				// Fall through to Google Translate
			}
		}
		try {
			result = await translateViaBrowserGoogle(trimmed, sourceLang, targetLang);
		} catch {
			result = await translateViaBrowserMyMemory(trimmed, sourceLang, targetLang);
		}
	}

	translationCache.set(cacheKey, result);
	return result;
}
