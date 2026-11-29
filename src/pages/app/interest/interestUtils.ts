import type { TFunction } from "i18next";
import { formatRelativeTime } from "../../../utils/relativeTime";
import type { StoredInterestView } from "../../../services/interestViewsStore";
import { validateMediaHash, extractMediaHashFromUrl } from "../../../utils/media";
import type { BrowseCard } from "../GridPage.types";

export type InterestTab = "views" | "taps" | "sent";

export type InterestItem = {
	profileId: string;
	displayName: string | null;
	imageHash: string | null;
	timestamp: number | null;
	tapType: number | null;
	viewCount: number | null;
	canOpenProfile: boolean;
	isFromCache?: boolean;
	isMutual?: boolean;
	isRead?: boolean;
	onlineUntil?: number | null;
	rightNow?: string | null;
	isFavorite?: boolean;
	photoChangeCount?: number;
};

export const PREVIEW_ID_PREFIX = "preview:";

export function fromStoredView(row: StoredInterestView): InterestItem {
	return {
		profileId: row.profileId,
		displayName: row.displayName,
		imageHash: row.imageHash,
		timestamp: row.timestamp ?? row.updatedAt,
		tapType: null,
		viewCount: row.viewCount,
		canOpenProfile: !row.profileId.startsWith(PREVIEW_ID_PREFIX),
		isFromCache: true,
	};
}

export function toStoredView(item: InterestItem): Omit<StoredInterestView, "updatedAt"> {
	return {
		profileId: item.profileId,
		displayName: item.displayName ?? "",
		imageHash: item.imageHash,
		timestamp: item.timestamp,
		viewCount: item.viewCount,
	};
}

export function isPlaceholderName(name: string | null | undefined, profileId: string): boolean {
	return !name || !name.trim() || name.trim() === `Profile ${profileId}`;
}

function mergeViewItem(
	cached: InterestItem | null,
	incoming: InterestItem,
): InterestItem {
	if (!cached) {
		return incoming;
	}

	const incomingLooksPlaceholder = isPlaceholderName(
		incoming.displayName,
		incoming.profileId,
	);
	const cachedLooksPlaceholder = isPlaceholderName(
		cached.displayName,
		cached.profileId,
	);

	const isIncomingPreview = incoming.profileId.startsWith(PREVIEW_ID_PREFIX);
	const isCachedPreview = cached.profileId.startsWith(PREVIEW_ID_PREFIX);

	return {
		// Prefer real ID over preview ID
		profileId: isIncomingPreview && !isCachedPreview ? cached.profileId : incoming.profileId,
		displayName:
			incomingLooksPlaceholder && !cachedLooksPlaceholder
				? cached.displayName!.trim()
				: incomingLooksPlaceholder
					? null
					: incoming.displayName!.trim(),
		imageHash: incoming.imageHash ?? cached.imageHash,
		timestamp:
			incoming.timestamp != null && cached.timestamp != null
				? Math.max(incoming.timestamp, cached.timestamp)
				: (incoming.timestamp ?? cached.timestamp),
		tapType: incoming.tapType ?? cached.tapType,
		viewCount:
			incoming.viewCount != null && cached.viewCount != null
				? Math.max(incoming.viewCount, cached.viewCount)
				: (incoming.viewCount ?? cached.viewCount),
		canOpenProfile: incoming.canOpenProfile || cached.canOpenProfile,
		isFromCache: incoming.isFromCache ?? cached.isFromCache,
		isMutual: incoming.isMutual ?? cached.isMutual,
		isFavorite: incoming.isFavorite || cached.isFavorite,
		photoChangeCount: incoming.photoChangeCount ?? cached.photoChangeCount,
		onlineUntil: incoming.onlineUntil ?? cached.onlineUntil,
		rightNow: incoming.rightNow ?? cached.rightNow,
	};
}

export function asObject(value: unknown): Record<string, unknown> | null {
	if (typeof value !== "object" || value === null) {
		return null;
	}
	return value as Record<string, unknown>;
}

function toStringId(value: unknown): string | null {
	if (typeof value === "string" && value.trim().length > 0) {
		return value;
	}
	if (typeof value === "number" && Number.isFinite(value)) {
		return String(value);
	}
	return null;
}

export function toNumber(value: unknown): number | null {
	if (typeof value === "number" && Number.isFinite(value)) {
		return value;
	}
	if (typeof value === "string" && value.trim().length > 0) {
		const parsed = Number(value);
		if (Number.isFinite(parsed)) {
			return parsed;
		}
	}
	return null;
}

function getItemDisplayName(entry: Record<string, unknown>, profileId?: string | null): string | null {
	for (const value of [entry.displayName, entry.name, entry.senderDisplayName, entry.profileName]) {
		if (typeof value === "string") {
			const trimmed = value.trim();
			if (trimmed.length > 0 && (!profileId || trimmed !== `Profile ${profileId}`)) {
				return trimmed;
			}
		}
	}
	return null;
}

function getItemImageHash(entry: Record<string, unknown>): string | null {
	const candidates = [entry.profileImageMediaHash, entry.photoHash, entry.mediaHash];
	for (const candidate of candidates) {
		if (typeof candidate === "string" && validateMediaHash(candidate)) {
			return candidate;
		}
	}
	return null;
}

function getItemRightNow(entry: Record<string, unknown>): string | null {
	return typeof entry.rightNow === "string" ? entry.rightNow : null;
}

function getItemTimestamp(entry: Record<string, unknown>): number | null {
	return (
		toNumber(entry.timestamp) ??
		toNumber(entry.sentOn) ??
		toNumber(entry.readOn) ??
		toNumber(entry.lastViewedAt) ??
		toNumber(entry.lastViewed) ??
		toNumber(entry.seen)
	);
}

function getViewEntryRecord(entry: unknown): Record<string, unknown> | null {
	const obj = asObject(entry);
	if (!obj) {
		return null;
	}

	const nestedCandidates = [obj.profile, obj.preview, obj.viewer, obj.user];
	for (const candidate of nestedCandidates) {
		const nested = asObject(candidate);
		if (nested) {
			return {
				...obj,
				...nested,
			};
		}
	}

	return obj;
}

function getViewProfileId(entry: Record<string, unknown>): string | null {
	return (
		toStringId(entry.profileId) ??
		toStringId(entry.viewerProfileId) ??
		toStringId(entry.senderId) ??
		toStringId(entry.id)
	);
}

function getPreviewSyntheticId(
	entry: Record<string, unknown>,
	index: number,
	resolvedHash?: string | null,
): string {
	const hash = resolvedHash ?? getItemImageHash(entry) ?? "nohash";
	if (hash !== "nohash") {
		// Keep preview IDs stable across refreshes for the same hash.
		return `${PREVIEW_ID_PREFIX}${hash}`;
	}
	const seen = toNumber(entry.lastViewed) ?? toNumber(entry.seen) ?? toNumber(entry.timestamp) ?? 0;
	return `${PREVIEW_ID_PREFIX}${hash}:${seen}:${index}`;
}

export type BrowseHashMatch = {
	profileId: string;
	displayName: string | null;
	imageHash?: string | null;
	onlineUntil: number | null;
	rightNow: string | null;
};

export function normalizeViews(
	payload: unknown,
	previouslyCached: InterestItem[],
	_t: TFunction,
	browseHashIndex?: Map<string, BrowseHashMatch>,
	knownProfileIndex?: Map<string, BrowseHashMatch>,
): InterestItem[] {
	const root = asObject(payload);
	if (!root) return previouslyCached;
	const dataRoot = asObject(root.data);

	const profilesRaw = Array.isArray(root.profiles) ? root.profiles : Array.isArray(dataRoot?.profiles) ? dataRoot.profiles : [];
	const previewsRaw = Array.isArray(root.previews) ? root.previews : Array.isArray(dataRoot?.previews) ? dataRoot.previews : [];

	// 1. Helper map for quick access to known profiles (by hash).
	// Seed from persistent DB + browse grid first, then let previously-resolved
	// interest entries fill gaps since they may carry more recent hashes.
	const hashToProfile = new Map<string, InterestItem>();
	if (browseHashIndex) {
		for (const [hash, match] of browseHashIndex) {
			hashToProfile.set(hash, {
				profileId: match.profileId,
				displayName: match.displayName,
				imageHash: match.imageHash ?? hash,
				timestamp: null,
				tapType: null,
				viewCount: null,
				canOpenProfile: true,
				isFromCache: true,
				onlineUntil: match.onlineUntil,
				rightNow: match.rightNow,
			});
		}
	}
	for (const item of previouslyCached) {
		if (item.imageHash && !item.profileId.startsWith(PREVIEW_ID_PREFIX)) {
			const existing = hashToProfile.get(item.imageHash);
			if (!existing || isPlaceholderName(existing.displayName, existing.profileId)) {
				hashToProfile.set(item.imageHash, {
					...item,
					displayName:
						!isPlaceholderName(item.displayName, item.profileId)
							? item.displayName!.trim()
							: (existing?.displayName ?? null),
				});
			}
		}
	}

	const applyKnownProfileFallback = (item: InterestItem): InterestItem => {
		let resolved = item;
		if (resolved.profileId.startsWith(PREVIEW_ID_PREFIX)) {
			const previewSuffix = resolved.profileId.slice(PREVIEW_ID_PREFIX.length);
			const lookupHash =
				resolved.imageHash ??
				(!previewSuffix.startsWith("nohash") && validateMediaHash(previewSuffix)
					? previewSuffix
					: null);
			const recovered = lookupHash ? hashToProfile.get(lookupHash) : null;
			if (!recovered || recovered.profileId.startsWith(PREVIEW_ID_PREFIX)) {
				return resolved;
			}
			const cleanItemName = !isPlaceholderName(resolved.displayName, resolved.profileId)
				? resolved.displayName!.trim()
				: null;
			const cleanRecoveredName = !isPlaceholderName(recovered.displayName, recovered.profileId)
				? recovered.displayName!.trim()
				: null;
			resolved = {
				...resolved,
				profileId: recovered.profileId,
				displayName: cleanItemName ?? cleanRecoveredName,
				imageHash: resolved.imageHash ?? recovered.imageHash ?? lookupHash,
				canOpenProfile: true,
				isFromCache: true,
				onlineUntil: resolved.onlineUntil ?? recovered.onlineUntil,
				rightNow: resolved.rightNow ?? recovered.rightNow,
			};
		}

		const known = knownProfileIndex?.get(resolved.profileId);
		if (!known) return resolved;
		return {
			...resolved,
			displayName: isPlaceholderName(resolved.displayName, resolved.profileId)
				? (known.displayName && !isPlaceholderName(known.displayName, resolved.profileId)
						? known.displayName.trim()
						: null)
				: resolved.displayName!.trim(),
			imageHash: resolved.imageHash ?? known.imageHash ?? null,
			onlineUntil: resolved.onlineUntil ?? known.onlineUntil,
			rightNow: resolved.rightNow ?? known.rightNow,
		};
	};

	const hydratedCached = previouslyCached.map(applyKnownProfileFallback);

	// 2. Normalize raw data from server
	const incomingProfiles = profilesRaw.map((entry): InterestItem | null => {
		const obj = getViewEntryRecord(entry);
		if (!obj) return null;
		const profileId = getViewProfileId(obj);
		if (!profileId) return null;
		return applyKnownProfileFallback({
			profileId,
			displayName: getItemDisplayName(obj, profileId),
			imageHash: getItemImageHash(obj),
			timestamp: getItemTimestamp(obj),
			tapType: null,
			viewCount: toNumber(asObject(obj.viewedCount)?.totalCount),
			canOpenProfile: true,
			isFromCache: false,
			onlineUntil: toNumber(obj.onlineUntil),
			rightNow: getItemRightNow(obj),
		});
	}).filter((it): it is InterestItem => it !== null);

	const incomingPreviews = previewsRaw.map((entry, index): InterestItem | null => {
		const obj = getViewEntryRecord(entry);
		if (!obj) return null;
		const imageHash = getItemImageHash(obj);

		// CHECK: Have we seen this hash before?
		const recoveredMatch = imageHash ? hashToProfile.get(imageHash) : null;

		const profileId = recoveredMatch
			? recoveredMatch.profileId
			: (getViewProfileId(obj) ?? getPreviewSyntheticId(obj, index, imageHash));
		const known = !profileId.startsWith(PREVIEW_ID_PREFIX)
			? knownProfileIndex?.get(profileId)
			: undefined;

		const recoveredName =
			recoveredMatch && !isPlaceholderName(recoveredMatch.displayName, recoveredMatch.profileId)
				? recoveredMatch.displayName!.trim()
				: null;
		const knownName =
			known && !isPlaceholderName(known.displayName, profileId)
				? known.displayName!.trim()
				: null;

		return applyKnownProfileFallback({
			profileId,
			displayName: getItemDisplayName(obj, profileId) ?? recoveredName ?? knownName ?? null,
			imageHash: imageHash ?? known?.imageHash ?? null,
			timestamp: getItemTimestamp(obj),
			tapType: null,
			viewCount: toNumber(asObject(obj.viewedCount)?.totalCount),
			canOpenProfile: recoveredMatch ? true : (getViewProfileId(obj) !== null),
			isFromCache: !!recoveredMatch,
			onlineUntil: recoveredMatch ? recoveredMatch.onlineUntil : (known?.onlineUntil ?? toNumber(obj.onlineUntil)),
			rightNow: recoveredMatch ? recoveredMatch.rightNow : (known?.rightNow ?? getItemRightNow(obj)),
		});
	}).filter((it): it is InterestItem => it !== null);

	// 3. Merging
	const mergedMap = new Map<string, InterestItem>();

	// First, all items from cache (history), merging any duplicates resolved from previews
	for (const item of hydratedCached) {
		const existing = mergedMap.get(item.profileId);
		mergedMap.set(item.profileId, mergeViewItem(existing ?? null, item));
	}

	// Stale synthetic preview IDs (e.g. from before this hash was resolvable) keyed by
	// hash, so a newly-recovered real ID for the same hash can evict its old locked twin.
	const staleSyntheticIdByHash = new Map<string, string>();
	for (const item of hydratedCached) {
		if (item.profileId.startsWith(PREVIEW_ID_PREFIX) && item.imageHash) {
			staleSyntheticIdByHash.set(item.imageHash, item.profileId);
		}
	}

	// Then fresh profiles/previews from server (overwrite old items with new timestamps)
	for (const incoming of [...incomingProfiles, ...incomingPreviews]) {
		if (!incoming.profileId.startsWith(PREVIEW_ID_PREFIX) && incoming.imageHash) {
			const staleId = staleSyntheticIdByHash.get(incoming.imageHash);
			if (staleId && staleId !== incoming.profileId) {
				mergedMap.delete(staleId);
			}
		}
		const existing = mergedMap.get(incoming.profileId);
		mergedMap.set(incoming.profileId, mergeViewItem(existing ?? null, incoming));
	}

	return Array.from(mergedMap.values()).sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0));
}

export function normalizeTaps(payload: unknown, _t: TFunction): InterestItem[] {
	const root = asObject(payload);
	if (!root || !Array.isArray(root.profiles)) return [];

	const mergedMap = new Map<string, InterestItem>();

	for (const entry of root.profiles) {
		const obj = asObject(entry);
		if (!obj) continue;
		const profileId = toStringId(obj.profileId) ?? toStringId(obj.senderId);
		if (!profileId) continue;

		const incoming: InterestItem = {
			profileId,
			displayName: getItemDisplayName(obj),
			imageHash: getItemImageHash(obj),
			timestamp: getItemTimestamp(obj),
			tapType: toNumber(obj.tapType),
			viewCount: null,
			canOpenProfile: true,
			isMutual: obj.isMutual === true || obj.mutual === true,
			onlineUntil: toNumber(obj.onlineUntil),
			rightNow: getItemRightNow(obj),
		};

		const existing = mergedMap.get(profileId);
		// For taps, we prefer the one with the newer timestamp if duplicates exist
		if (!existing || (incoming.timestamp ?? 0) > (existing.timestamp ?? 0)) {
			mergedMap.set(profileId, incoming);
		}
	}

	return Array.from(mergedMap.values()).sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0));
}

/**
 * The sent-taps endpoint only returns bare IDs (no name/photo), unlike
 * received taps/views which come back pre-enriched. Recover a display name
 * and image the same way locked view-previews are recovered — by matching
 * against profiles already seen in the browse grid — keyed by profile ID
 * here since we already have a real ID, not just an image hash.
 */
export function normalizeSentTaps(
	payload: unknown,
	browseIdIndex?: Map<string, BrowseCard>,
): InterestItem[] {
	const rows = Array.isArray(payload) ? payload : [];

	const mergedMap = new Map<string, InterestItem>();

	for (const entry of rows) {
		const obj = asObject(entry);
		if (!obj) continue;
		if (obj.deleted === true) continue;

		const profileId = toStringId(obj.receiverId);
		if (!profileId) continue;

		const match = browseIdIndex?.get(profileId);
		const imageHash = match?.primaryImageUrl ? extractMediaHashFromUrl(match.primaryImageUrl) : null;

		const incoming: InterestItem = {
			profileId,
			displayName: match?.displayName ?? null,
			imageHash,
			timestamp: toNumber(obj.sentOn),
			tapType: toNumber(obj.tapType),
			viewCount: null,
			canOpenProfile: true,
			isFromCache: !!match,
			isRead: obj.readOn != null,
			onlineUntil: match?.onlineUntil ?? null,
			rightNow: match?.rightNow ?? null,
		};

		const existing = mergedMap.get(profileId);
		if (!existing || (incoming.timestamp ?? 0) > (existing.timestamp ?? 0)) {
			mergedMap.set(profileId, incoming);
		}
	}

	return Array.from(mergedMap.values()).sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0));
}

const PROFILE_LOOKUP_CHUNK_SIZE = 30;

/**
 * Selects real profile IDs that should be refreshed via `POST /v3/profiles`:
 * seeded favorites/priority IDs, any entry still missing a display name or photo,
 * and up to `recentLimit` newest non-preview viewers so name updates and full
 * `medias` hashes are continuously captured.
 */
export function collectRecentViewerRefreshIds(
	items: InterestItem[],
	seedIds?: Iterable<string>,
	recentLimit = PROFILE_LOOKUP_CHUNK_SIZE,
): Set<string> {
	const refreshIds = new Set<string>(seedIds);
	let recentCount = 0;
	for (const item of items) {
		if (item.profileId.startsWith(PREVIEW_ID_PREFIX)) continue;
		if (
			item.isFavorite ||
			isPlaceholderName(item.displayName, item.profileId) ||
			!item.imageHash ||
			recentCount < recentLimit
		) {
			refreshIds.add(item.profileId);
		}
		recentCount += 1;
	}
	return refreshIds;
}

/**
 * Resolves display name/photo for sent-tap entries the browse-grid cache
 * couldn't identify, via the same bulk cascade endpoint (POST /v3/profiles)
 * SettingsBlockedPage/SharedAlbumsPage use to enrich id-only lists. Chunked
 * to 50 ids per request; a failed chunk just leaves its entries id-only
 * rather than failing the whole list.
 */
export async function enrichInterestItemsWithProfiles(
	items: InterestItem[],
	getProfilesByIds: (profileIds: (string | number)[]) => Promise<unknown>,
	options?: { refreshIds?: Set<string> },
): Promise<{
	items: InterestItem[];
	extraHashesByProfileId: Map<string, string[]>;
	favoriteByProfileId: Map<string, boolean>;
}> {
	const targetIds = Array.from(
		new Set(
			items
				.filter(
					(item) =>
						!item.profileId.startsWith(PREVIEW_ID_PREFIX) &&
						(isPlaceholderName(item.displayName, item.profileId) ||
							!item.imageHash ||
							options?.refreshIds?.has(item.profileId)),
				)
				.map((item) => item.profileId),
		),
	);
	const extraHashesByProfileId = new Map<string, string[]>();
	const favoriteByProfileId = new Map<string, boolean>();
	if (targetIds.length === 0) {
		return { items, extraHashesByProfileId, favoriteByProfileId };
	}

	const chunks: string[][] = [];
	for (let i = 0; i < targetIds.length; i += PROFILE_LOOKUP_CHUNK_SIZE) {
		chunks.push(targetIds.slice(i, i + PROFILE_LOOKUP_CHUNK_SIZE));
	}

	const detailsById = new Map<
		string,
		{
			displayName: string | null;
			imageHash: string | null;
			onlineUntil: number | null;
			rightNow: string | null;
			isFavorite: boolean;
		}
	>();
	await Promise.all(
		chunks.map(async (chunk) => {
			try {
				const raw = await getProfilesByIds(chunk);
				const profiles = asObject(raw)?.profiles;
				if (!Array.isArray(profiles)) return;
				for (const entry of profiles) {
					const obj = asObject(entry);
					if (!obj) continue;
					const profileId = toStringId(obj.profileId);
					if (!profileId) continue;
					const medias = Array.isArray(obj.medias)
						? obj.medias
								.map((m) => asObject(m)?.mediaHash)
								.filter((h): h is string => typeof h === "string" && validateMediaHash(h))
						: [];
					const primaryHash = getItemImageHash(obj) ?? medias[0] ?? null;
					const isFav = obj.isFavorite === true || obj.favorite === true;
					if (medias.length > 0) {
						extraHashesByProfileId.set(profileId, medias);
					}
					if (isFav) {
						favoriteByProfileId.set(profileId, true);
					}
					detailsById.set(profileId, {
						displayName: getItemDisplayName(obj, profileId),
						imageHash: primaryHash,
						onlineUntil: toNumber(obj.onlineUntil),
						rightNow: getItemRightNow(obj),
						isFavorite: isFav,
					});
				}
			} catch {
				// Chunk failed — its entries keep their existing values below.
			}
		}),
	);

	if (detailsById.size === 0) {
		return { items, extraHashesByProfileId, favoriteByProfileId };
	}

	const updated = items.map((item) => {
		const details = detailsById.get(item.profileId);
		if (!details) return item;
		const resolvedName =
			details.displayName && !isPlaceholderName(details.displayName, item.profileId)
				? details.displayName
				: isPlaceholderName(item.displayName, item.profileId)
					? null
					: item.displayName;
		return {
			...item,
			displayName: resolvedName,
			imageHash: details.imageHash ?? item.imageHash,
			onlineUntil: details.onlineUntil ?? item.onlineUntil,
			rightNow: details.rightNow ?? item.rightNow,
			isFavorite: details.isFavorite || item.isFavorite,
			isFromCache: true,
		};
	});

	return { items: updated, extraHashesByProfileId, favoriteByProfileId };
}

export async function enrichSentTapsWithProfiles(
	items: InterestItem[],
	getProfilesByIds: (profileIds: (string | number)[]) => Promise<unknown>,
): Promise<InterestItem[]> {
	const { items: enriched } = await enrichInterestItemsWithProfiles(items, getProfilesByIds);
	return enriched;
}

export function formatTimestamp(
	timestamp: number | null,
	t: TFunction,
	now: number = Date.now(),
): string {
	const formatted = formatRelativeTime(timestamp, now);
	return formatted || t("interest_page.unknown_time");
}

export function tapLabel(tapType: number | null, t: TFunction): string {
	switch (tapType) {
		case 0:
			return t("interest_page.tap_labels.friendly");
		case 1:
			return t("interest_page.tap_labels.hot");
		case 2:
			return t("interest_page.tap_labels.looking");
		default:
			return t("interest_page.tap_labels.default");
	}
}

export function getTapEmoji(tapType: number | null): string {
	switch (tapType) {
		case 0:
			return "👋";
		case 1:
			return "🔥";
		case 2:
			return "😈";
		default:
			return "🔥";
	}
}
