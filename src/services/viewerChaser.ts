import type { TFunction } from "i18next";
import { VIEW_RECEIVED_EVENT } from "../components/ChatRealtimeBridge";
import {
	getAllCachedBrowseCardsById,
	getAllCachedBrowseCardsByImageHash,
} from "../pages/app/gridpage/cache";
import {
	collectRecentViewerRefreshIds,
	enrichInterestItemsWithProfiles,
	fromStoredView,
	normalizeViews,
	toStoredView,
	type BrowseHashMatch,
} from "../pages/app/interest/interestUtils";
import { fetchAndStoreAvatar } from "./avatarStore";
import * as chatDb from "./chatDb";
import { interestViewsStore } from "./interestViewsStore";
import { extractMediaHashFromUrl } from "../utils/media";
import { appLog } from "../utils/logger";

type ViewerChaseApi = {
	getViews: () => Promise<unknown>;
	getProfilesByIds: (profileIds: (string | number)[]) => Promise<unknown>;
};

const IDLE_CHASE_INTERVAL_MS = 20_000;
const MIN_PASS_COOLDOWN_MS = 8_000;
const EVENT_DEBOUNCE_MS = 400;
const INITIAL_CHASE_DELAY_MS = 1_500;
const MAX_AVATARS_PER_PASS = 30;
const MAX_LIVE_REFRESH_PROFILES = 50;

let lastChaseAt = 0;
let activeChasePromise: Promise<number> | null = null;
let queuedForceChase = false;
let queuedOnUpdated: (() => void) | undefined;

/**
 * Runs a single background pass to harvest *Viewed Me* entries, resolve
 * `preview:<hash>` stubs against `known_profiles` / `profile_photo_history` /
 * live `browseCache`, hydrate full profile details via `POST /v3/profiles`,
 * and cache every viewer's avatar locally before they move away or swap photos.
 */
export async function runViewerChasePass(
	api: ViewerChaseApi,
	t: TFunction,
	options?: { force?: boolean; onUpdated?: () => void },
): Promise<number> {
	if (activeChasePromise) {
		if (options?.force) {
			queuedForceChase = true;
			if (options.onUpdated) {
				queuedOnUpdated = options.onUpdated;
			}
		}
		return activeChasePromise;
	}
	const now = Date.now();
	if (!options?.force && now - lastChaseAt < MIN_PASS_COOLDOWN_MS) {
		return 0;
	}

	activeChasePromise = (async () => {
		try {
			lastChaseAt = Date.now();
			const [viewsResponse, cachedRows, dbDirectory] = await Promise.all([
				api.getViews(),
				interestViewsStore.getAll(),
				chatDb.getKnownProfileDirectory().catch(() => ({
					byProfileId: new Map<string, chatDb.KnownProfileDirectoryEntry>(),
					byImageHash: new Map<string, chatDb.KnownProfileDirectoryEntry>(),
				})),
			]);

			const cachedViews = cachedRows.map(fromStoredView);

			const browseMatches = new Map<string, BrowseHashMatch>();
			for (const [hash, entry] of dbDirectory.byImageHash) {
				browseMatches.set(hash, {
					profileId: entry.profileId,
					displayName: entry.displayName,
					imageHash: entry.primaryImageHash ?? hash,
					onlineUntil: null,
					rightNow: null,
				});
			}
			for (const [hash, card] of getAllCachedBrowseCardsByImageHash()) {
				const existing = browseMatches.get(hash);
				browseMatches.set(hash, {
					profileId: card.profileId,
					displayName: card.displayName ?? existing?.displayName ?? null,
					imageHash: hash,
					onlineUntil: card.onlineUntil ?? null,
					rightNow: card.rightNow ?? null,
				});
			}

			const knownProfileMatches = new Map<string, BrowseHashMatch>();
			for (const [profileId, entry] of dbDirectory.byProfileId) {
				knownProfileMatches.set(profileId, {
					profileId,
					displayName: entry.displayName,
					imageHash: entry.primaryImageHash,
					onlineUntil: null,
					rightNow: null,
				});
			}
			for (const [profileId, card] of getAllCachedBrowseCardsById()) {
				const existing = knownProfileMatches.get(profileId);
				const cardHash = card.primaryImageUrl
					? extractMediaHashFromUrl(card.primaryImageUrl)
					: null;
				knownProfileMatches.set(profileId, {
					profileId,
					displayName: card.displayName ?? existing?.displayName ?? null,
					imageHash: cardHash ?? existing?.imageHash ?? null,
					onlineUntil: card.onlineUntil ?? null,
					rightNow: card.rightNow ?? null,
				});
			}

			const normalizedViews = normalizeViews(
				viewsResponse,
				cachedViews,
				t,
				browseMatches,
				knownProfileMatches,
			);

			// Refresh favorite viewers, viewers missing photo/name, AND the newest non-preview
			// viewers so display name edits and full medias hashes stay captured.
			const refreshIds = collectRecentViewerRefreshIds(
				normalizedViews,
				undefined,
				MAX_LIVE_REFRESH_PROFILES,
			);

			const enriched = await enrichInterestItemsWithProfiles(
				normalizedViews,
				api.getProfilesByIds,
				{ refreshIds },
			);

			const knownUpserts: chatDb.KnownProfileUpsertInput[] = [];
			const primaryHashesToSnag = new Set<string>();
			const extraHashesToSnag = new Set<string>();

			for (const item of enriched.items) {
				if (item.imageHash) {
					primaryHashesToSnag.add(item.imageHash);
				}
				if (item.profileId.startsWith("preview:")) continue;
				const extras = enriched.extraHashesByProfileId.get(item.profileId) ?? [];
				for (const h of extras) {
					if (!primaryHashesToSnag.has(h)) {
						extraHashesToSnag.add(h);
					}
				}
				const dbEntry = dbDirectory.byProfileId.get(item.profileId);
				knownUpserts.push({
					profileId: item.profileId,
					displayName: item.displayName,
					primaryImageHash: item.imageHash,
					extraImageHashes: extras,
					isFavorite:
						item.isFavorite ||
						enriched.favoriteByProfileId.get(item.profileId) ||
						dbEntry?.isFavorite ||
						undefined,
				});
			}

			if (knownUpserts.length > 0) {
				await chatDb.upsertKnownProfiles(knownUpserts).catch(() => undefined);
			}

			// Aggressively snag primary viewer avatars first, then extra gallery photos,
			// bounded to small concurrent batches so large sweeps don't spike memory/network.
			const hashesToSnag = [...primaryHashesToSnag, ...extraHashesToSnag].slice(
				0,
				MAX_AVATARS_PER_PASS,
			);
			const AVATAR_SNAG_CONCURRENCY = 4;
			let nextAvatarIdx = 0;
			const workers = Array.from(
				{ length: Math.min(AVATAR_SNAG_CONCURRENCY, hashesToSnag.length) },
				async () => {
					while (nextAvatarIdx < hashesToSnag.length) {
						const hash = hashesToSnag[nextAvatarIdx++];
						await fetchAndStoreAvatar(hash).catch(() => undefined);
					}
				},
			);
			void Promise.all(workers);

			await interestViewsStore.upsertMany(
				enriched.items.map((item) => toStoredView(item)),
			);

			options?.onUpdated?.();
			return enriched.items.length;
		} catch (error) {
			appLog.warn("[viewer-chaser] background pass failed", error);
			return 0;
		} finally {
			activeChasePromise = null;
			if (queuedForceChase) {
				const followUpOnUpdated = queuedOnUpdated ?? options?.onUpdated;
				queuedForceChase = false;
				queuedOnUpdated = undefined;
				void runViewerChasePass(api, t, { force: true, onUpdated: followUpOnUpdated });
			}
		}
	})();

	return activeChasePromise;
}

/**
 * Attaches a global `VIEW_RECEIVED_EVENT` listener + interval timer so incoming
 * profile views are chased aggressively both in foreground and background.
 */
export function startViewerChaser(
	api: ViewerChaseApi,
	t: TFunction,
	isSessionActive: () => boolean,
	onUpdated?: () => void,
): () => void {
	let debounceTimer: number | null = null;
	let scheduledDueAt = 0;
	let pendingForce = false;

	const scheduleChase = (force: boolean, delayMs: number) => {
		pendingForce = pendingForce || force;
		const desiredDueAt = Date.now() + delayMs;
		if (debounceTimer !== null) {
			if (desiredDueAt >= scheduledDueAt) {
				return;
			}
			window.clearTimeout(debounceTimer);
			debounceTimer = null;
		}
		scheduledDueAt = desiredDueAt;
		debounceTimer = window.setTimeout(() => {
			debounceTimer = null;
			scheduledDueAt = 0;
			const shouldForce = pendingForce;
			pendingForce = false;
			if (!isSessionActive()) return;
			void runViewerChasePass(api, t, { force: shouldForce, onUpdated });
		}, delayMs);
	};

	const onViewReceived = () => {
		scheduleChase(true, EVENT_DEBOUNCE_MS);
	};

	const onForegroundSignal = () => {
		if (!isSessionActive()) return;
		scheduleChase(false, 250);
	};

	const onVisibilityChange = () => {
		if (typeof document !== "undefined" && document.visibilityState === "visible") {
			onForegroundSignal();
		}
	};

	window.addEventListener(VIEW_RECEIVED_EVENT, onViewReceived);
	window.addEventListener("focus", onForegroundSignal);
	window.addEventListener("online", onForegroundSignal);
	if (typeof document !== "undefined") {
		document.addEventListener("visibilitychange", onVisibilityChange);
	}

	// Fast initial pass shortly after launch/login
	scheduleChase(true, INITIAL_CHASE_DELAY_MS);

	const intervalId = window.setInterval(() => {
		if (!isSessionActive()) return;
		void runViewerChasePass(api, t, { force: false, onUpdated });
	}, IDLE_CHASE_INTERVAL_MS);

	return () => {
		window.removeEventListener(VIEW_RECEIVED_EVENT, onViewReceived);
		window.removeEventListener("focus", onForegroundSignal);
		window.removeEventListener("online", onForegroundSignal);
		if (typeof document !== "undefined") {
			document.removeEventListener("visibilitychange", onVisibilityChange);
		}
		if (debounceTimer !== null) {
			window.clearTimeout(debounceTimer);
		}
		window.clearInterval(intervalId);
	};
}
