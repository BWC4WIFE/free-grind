import type { RestFetcher, RestResponse } from "../types/chat-service";
import { hasAnalyticsConsent } from "../utils/analyticsConsent";
import {
	GITHUB_REPO_NAME,
	GITHUB_REPO_OWNER,
	openGitHubIssueReport,
	type DebugBundle,
} from "../utils/issueTelemetry";
import { appLog } from "../utils/logger";

export class ApiFunctionError extends Error {
	status: number;
	payload: unknown;

	constructor(message: string, status: number, payload: unknown) {
		super(message);
		this.name = "ApiFunctionError";
		this.status = status;
		this.payload = payload;
	}
}

export const GRINDAPI_BASE = "https://grindapi.imaoreo.dev";

const CUSTOM_ISSUES_API_BASE = (import.meta.env.VITE_ISSUES_API_BASE || "").trim();

export function hasCustomIssueRelay(): boolean {
	return CUSTOM_ISSUES_API_BASE.length > 0;
}

export async function parseJsonSafe(response: RestResponse | Response): Promise<unknown> {
	try {
		return response.json();
	} catch {
		return null;
	}
}

export async function assertSuccess(response: RestResponse | Response, fallbackMessage: string) {
	const status = "status" in response ? response.status : (response as Response).status;
	if (status >= 200 && status < 300) {
		return;
	}

	const payload = await parseJsonSafe(response);
	let message = fallbackMessage;

	if (payload && typeof payload === "object") {
		const p = payload as Record<string, unknown>;
		if (typeof p.message === "string" && p.message) {
			message = p.message;
		} else if (typeof p.error === "string" && p.error) {
			message = p.error;
		}
	}

	throw new ApiFunctionError(message, status, payload);
}

export type SubmitIssueResult = {
	id: string;
	mode: "github" | "relay";
	url?: string;
	clipboardCopied?: boolean;
	wasTruncated?: boolean;
};

export async function submitIssueReport(
	data: {
		kind: "BUG" | "FEATURE";
		title: string;
		description: string;
		reporterName?: string;
		reporterContact?: string;
		appVersion?: string;
		platform?: string;
		otaChannel?: string;
		clientLogs?: Record<string, unknown>;
	},
	t: (key: string) => string,
	fetchRest?: RestFetcher
): Promise<SubmitIssueResult> {
	if (!CUSTOM_ISSUES_API_BASE) {
		const result = await openGitHubIssueReport({
			kind: data.kind,
			title: data.title,
			description: data.description,
			reporterName: data.reporterName,
			reporterContact: data.reporterContact,
			includeAppInfo: Boolean(data.appVersion || data.platform || data.otaChannel),
			includeDiagnostics: Boolean(data.clientLogs),
			debugBundle: data.clientLogs ? (data.clientLogs as unknown as DebugBundle) : null,
		});
		return {
			id: "github",
			mode: "github",
			url: result.url,
			clipboardCopied: result.clipboardCopied,
			wasTruncated: result.wasTruncated,
		};
	}

	const url = `${CUSTOM_ISSUES_API_BASE}/api/issues/submit`;
	const options = {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
		},
		body: JSON.stringify(data),
	};

	const response = fetchRest
		? await fetchRest(url, { method: "POST", body: data })
		: await fetch(url, options);

	let payload: { id?: string; error?: string } | null = null;
	try {
		payload = (await response.json()) as { id?: string; error?: string };
	} catch {
		payload = null;
	}

	const ok = "status" in response ? (response.status >= 200 && response.status < 300) : (response as Response).ok;
	if (!ok) {
		throw new ApiFunctionError(
			payload?.error || t("issues_form.submit_error"),
			"status" in response ? response.status : (response as Response).status,
			payload,
		);
	}

	if (!payload?.id) {
		throw new ApiFunctionError(t("issues_form.no_id_error"), 500, payload);
	}

	return { id: payload.id, mode: "relay" };
}

export type IssueStatus = "OPEN" | "IN_PROGRESS" | "CLOSED" | "RESOLVED";
export type IssueCategory = "BUG" | "FEATURE_REQUEST";

export type IssueResult = {
	id: string;
	number?: number;
	url?: string;
	title: string;
	description: string;
	status: IssueStatus;
	priority: string;
	category: IssueCategory;
	createdAt: string;
	updatedAt: string;
	reportedBy: { id: string; name: string } | null;
};

export type SearchIssuesParams = {
	search?: string;
	category?: IssueCategory;
	status?: IssueStatus;
	skip?: number;
	take?: number;
};

type GitHubIssueApiItem = {
	id: number;
	number: number;
	html_url: string;
	title: string;
	body: string | null;
	state: "open" | "closed";
	created_at: string;
	updated_at: string;
	labels?: Array<{ name?: string }>;
	user?: { id?: number; login?: string } | null;
	pull_request?: unknown;
};

function mapGitHubIssue(item: GitHubIssueApiItem): IssueResult {
	const labelNames = (item.labels ?? []).map((l) => (l.name ?? "").toLowerCase());
	const isFeature = labelNames.some(
		(name) => name.includes("feature") || name.includes("enhancement"),
	);
	return {
		id: String(item.id),
		number: item.number,
		url: item.html_url,
		title: item.title,
		description: item.body ?? "",
		status: item.state === "closed" ? "CLOSED" : "OPEN",
		priority: "normal",
		category: isFeature ? "FEATURE_REQUEST" : "BUG",
		createdAt: item.created_at,
		updatedAt: item.updated_at,
		reportedBy: item.user?.login
			? { id: String(item.user.id ?? item.user.login), name: item.user.login }
			: null,
	};
}

async function searchGitHubIssues(params: SearchIssuesParams): Promise<{
	data: IssueResult[];
	total: number;
	skip: number;
	take: number;
}> {
	const skip = params.skip ?? 0;
	const take = Math.max(1, params.take ?? 20);
	const page = Math.floor(skip / take) + 1;
	const search = params.search?.trim();

	if (search) {
		const qualifiers = [`repo:${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}`, "is:issue"];
		if (params.status === "OPEN" || params.status === "IN_PROGRESS") {
			qualifiers.push("is:open");
		} else if (params.status === "CLOSED" || params.status === "RESOLVED") {
			qualifiers.push("is:closed");
		}
		if (params.category === "FEATURE_REQUEST") {
			qualifiers.push("label:enhancement");
		} else if (params.category === "BUG") {
			qualifiers.push("label:bug");
		}

		const query = new URLSearchParams({
			q: `${search} ${qualifiers.join(" ")}`,
			per_page: String(take),
			page: String(page),
		});
		const response = await fetch(`https://api.github.com/search/issues?${query.toString()}`, {
			headers: { Accept: "application/vnd.github+json" },
		});
		if (!response.ok) {
			throw new Error(`GitHub issues search failed (${response.status})`);
		}
		const payload = (await response.json()) as {
			total_count?: number;
			items?: GitHubIssueApiItem[];
		};
		const items = (payload.items ?? []).filter((item) => !item.pull_request);
		return {
			data: items.map(mapGitHubIssue),
			total: payload.total_count ?? skip + items.length,
			skip,
			take,
		};
	}

	const query = new URLSearchParams({
		per_page: String(take),
		page: String(page),
		state:
			params.status === "CLOSED" || params.status === "RESOLVED"
				? "closed"
				: params.status === "OPEN" || params.status === "IN_PROGRESS"
					? "open"
					: "all",
	});
	if (params.category === "FEATURE_REQUEST") {
		query.set("labels", "enhancement");
	} else if (params.category === "BUG") {
		query.set("labels", "bug");
	}

	const response = await fetch(
		`https://api.github.com/repos/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/issues?${query.toString()}`,
		{ headers: { Accept: "application/vnd.github+json" } },
	);
	if (response.status === 410 || response.status === 404) {
		throw new Error(
			`GitHub Issues are currently disabled on ${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}. Enable Settings → General → Features → Issues on GitHub.`,
		);
	}
	if (!response.ok) {
		throw new Error(`Failed to load GitHub issues (${response.status})`);
	}

	const rawItems = (await response.json()) as GitHubIssueApiItem[];
	const mapped = rawItems.filter((item) => !item.pull_request).map(mapGitHubIssue);
	const hasNextPage = response.headers.get("link")?.includes('rel="next"') ?? false;

	return {
		data: mapped,
		total: hasNextPage ? skip + mapped.length + 1 : skip + mapped.length,
		skip,
		take,
	};
}

export async function searchIssues(params: SearchIssuesParams): Promise<{
	data: IssueResult[];
	total: number;
	skip: number;
	take: number;
}> {
	if (!CUSTOM_ISSUES_API_BASE) {
		return searchGitHubIssues(params);
	}

	const query = new URLSearchParams();
	if (params.search) query.set("search", params.search);
	if (params.category) query.set("category", params.category);
	if (params.status) query.set("status", params.status);
	if (params.skip !== undefined) query.set("skip", String(params.skip));
	if (params.take !== undefined) query.set("take", String(params.take));

	const response = await fetch(`${CUSTOM_ISSUES_API_BASE}/api/issues?${query.toString()}`);
	if (!response.ok) {
		throw new Error("Failed to load issues");
	}

	return response.json() as Promise<{ data: IssueResult[]; total: number; skip: number; take: number }>;
}

export async function trackUpdateCheck(data: {
	channel: string;
	platform: string;
	arch: string;
	version: string;
	appVersion: string;
}, fetchRest?: RestFetcher): Promise<void> {
	if (!hasAnalyticsConsent()) {
		return;
	}

	try {
		const url = `${GRINDAPI_BASE}/api/analytics/track-update`;
		const response = fetchRest
			? await fetchRest(url, { method: "POST", body: data })
			: await fetch(url, {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
				},
				body: JSON.stringify(data),
			});

		const status = "status" in response ? response.status : (response as Response).status;
		if (status < 200 || status >= 300) {
			appLog.warn(`Failed to track update check: ${status}`);
		}
	} catch (error) {
		appLog.error("Update tracking error:", error);
	}
}

export async function registerPresence(profileId: string | number, fetchRest?: RestFetcher): Promise<void> {
	if (!hasAnalyticsConsent()) {
		return;
	}

	try {
		const url = `${GRINDAPI_BASE}/api/presence/register`;
		const body = {
			profileId: String(profileId),
		};
		const response = fetchRest
			? await fetchRest(url, { method: "POST", body })
			: await fetch(url, {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
				},
				body: JSON.stringify(body),
			});

		const status = "status" in response ? response.status : (response as Response).status;
		if (status < 200 || status >= 300) {
			appLog.warn(`Failed to register presence: ${status}`);
		}
	} catch (error) {
		appLog.error("Presence registration error:", error);
	}
}
