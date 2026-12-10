import { useCallback, useEffect, useState } from "react";
import { getSavedAccountProfile } from "./savedAccountProfiles";

export const CHAT_PROFILE_LOCKS_STORAGE_KEY = "fg-chat-profile-locks-v1";
export const CHAT_PROFILE_LOCKS_CHANGED_EVENT = "fg:chat-profile-locks-changed";

export interface ChatProfileLock {
	id: string;
	conversationId: string | null;
	peerProfileId: string | null;
	peerDisplayName: string | null;
	allowedProfileId: string;
	allowedProfileLabel: string | null;
	lockedAt: number;
}

type StoredLockMap = Record<string, ChatProfileLock>;

function normalizeId(value: string | number | null | undefined): string | null {
	if (value == null) return null;
	const trimmed = String(value).trim();
	return trimmed ? trimmed : null;
}

function buildLockKey(conversationId: string | null, peerProfileId: string | null): string | null {
	if (conversationId) return `conv:${conversationId}`;
	if (peerProfileId) return `peer:${peerProfileId}`;
	return null;
}

function readLockMap(): StoredLockMap {
	if (typeof window === "undefined") {
		return {};
	}
	try {
		const raw = window.localStorage.getItem(CHAT_PROFILE_LOCKS_STORAGE_KEY);
		if (!raw) {
			return {};
		}
		const parsed = JSON.parse(raw) as unknown;
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
			return {};
		}
		const result: StoredLockMap = {};
		for (const [key, item] of Object.entries(parsed as Record<string, unknown>)) {
			if (!item || typeof item !== "object") continue;
			const candidate = item as Partial<ChatProfileLock>;
			const allowedProfileId = normalizeId(candidate.allowedProfileId);
			if (!allowedProfileId) continue;
			const conversationId = normalizeId(candidate.conversationId);
			const peerProfileId = normalizeId(candidate.peerProfileId);
			const id = normalizeId(candidate.id) ?? buildLockKey(conversationId, peerProfileId) ?? key;
			result[id] = {
				id,
				conversationId,
				peerProfileId,
				peerDisplayName:
					typeof candidate.peerDisplayName === "string" && candidate.peerDisplayName.trim()
						? candidate.peerDisplayName.trim()
						: null,
				allowedProfileId,
				allowedProfileLabel:
					typeof candidate.allowedProfileLabel === "string" && candidate.allowedProfileLabel.trim()
						? candidate.allowedProfileLabel.trim()
						: null,
				lockedAt: typeof candidate.lockedAt === "number" ? candidate.lockedAt : Date.now(),
			};
		}
		return result;
	} catch {
		return {};
	}
}

function writeLockMap(map: StoredLockMap): void {
	if (typeof window === "undefined") {
		return;
	}
	try {
		const keys = Object.keys(map);
		if (keys.length === 0) {
			window.localStorage.removeItem(CHAT_PROFILE_LOCKS_STORAGE_KEY);
		} else {
			window.localStorage.setItem(CHAT_PROFILE_LOCKS_STORAGE_KEY, JSON.stringify(map));
		}
		window.dispatchEvent(new CustomEvent(CHAT_PROFILE_LOCKS_CHANGED_EVENT));
	} catch {
		// Ignore localStorage quota/private mode errors.
	}
}

export function listChatProfileLocks(): ChatProfileLock[] {
	return Object.values(readLockMap()).sort((a, b) => b.lockedAt - a.lockedAt);
}

export function getChatProfileLock(target: {
	conversationId?: string | null;
	peerProfileId?: string | number | null;
}): ChatProfileLock | null {
	const convId = normalizeId(target.conversationId);
	const peerId = normalizeId(target.peerProfileId);
	if (!convId && !peerId) {
		return null;
	}
	const map = readLockMap();
	if (convId && map[`conv:${convId}`]) {
		return map[`conv:${convId}`];
	}
	for (const lock of Object.values(map)) {
		if (convId && lock.conversationId === convId) {
			return lock;
		}
		if (peerId && lock.peerProfileId === peerId) {
			return lock;
		}
	}
	return null;
}

export function isChatLockedForProfile(
	lock: ChatProfileLock | null | undefined,
	activeProfileId: string | number | null | undefined,
): boolean {
	if (!lock) return false;
	const active = normalizeId(activeProfileId);
	return active == null || active !== lock.allowedProfileId;
}

export function resolveLockedOwnerLabel(lock: ChatProfileLock): string {
	const cached = getSavedAccountProfile(lock.allowedProfileId);
	if (cached.displayName?.trim()) {
		return cached.displayName.trim();
	}
	if (lock.allowedProfileLabel?.trim()) {
		return lock.allowedProfileLabel.trim();
	}
	return `Profile ${lock.allowedProfileId}`;
}

export function setChatProfileLock(input: {
	conversationId?: string | null;
	peerProfileId?: string | number | null;
	peerDisplayName?: string | null;
	allowedProfileId: string | number;
	allowedProfileLabel?: string | null;
}): ChatProfileLock | null {
	const conversationId = normalizeId(input.conversationId);
	const peerProfileId = normalizeId(input.peerProfileId);
	const allowedProfileId = normalizeId(input.allowedProfileId);
	const key = buildLockKey(conversationId, peerProfileId);
	if (!key || !allowedProfileId) {
		return null;
	}

	const map = readLockMap();
	// Remove any older peer-only / conv-only lock covering the same chat so reassigning doesn't leave duplicates.
	for (const [existingKey, existing] of Object.entries(map)) {
		if (
			(conversationId && existing.conversationId === conversationId) ||
			(peerProfileId && existing.peerProfileId === peerProfileId)
		) {
			delete map[existingKey];
		}
	}

	const resolvedLabel =
		input.allowedProfileLabel?.trim() ||
		getSavedAccountProfile(allowedProfileId).displayName?.trim() ||
		null;

	const record: ChatProfileLock = {
		id: key,
		conversationId,
		peerProfileId,
		peerDisplayName: input.peerDisplayName?.trim() || null,
		allowedProfileId,
		allowedProfileLabel: resolvedLabel,
		lockedAt: Date.now(),
	};
	map[key] = record;
	writeLockMap(map);
	return record;
}

export function removeChatProfileLock(target: {
	id?: string;
	conversationId?: string | null;
	peerProfileId?: string | number | null;
}): boolean {
	const map = readLockMap();
	const id = normalizeId(target.id);
	const convId = normalizeId(target.conversationId);
	const peerId = normalizeId(target.peerProfileId);
	let removed = false;

	if (id && map[id]) {
		delete map[id];
		removed = true;
	}
	for (const [existingKey, existing] of Object.entries(map)) {
		if (
			(convId && existing.conversationId === convId) ||
			(peerId && existing.peerProfileId === peerId)
		) {
			delete map[existingKey];
			removed = true;
		}
	}

	if (removed) {
		writeLockMap(map);
	}
	return removed;
}

export function exportChatProfileLocksForBackup(): ChatProfileLock[] {
	return listChatProfileLocks();
}

export function mergeChatProfileLocksFromBackup(incoming: unknown): number {
	if (!Array.isArray(incoming)) {
		return 0;
	}
	const map = readLockMap();
	let added = 0;
	for (const raw of incoming) {
		if (!raw || typeof raw !== "object") continue;
		const candidate = raw as Partial<ChatProfileLock>;
		const allowedProfileId = normalizeId(candidate.allowedProfileId);
		const conversationId = normalizeId(candidate.conversationId);
		const peerProfileId = normalizeId(candidate.peerProfileId);
		const key = normalizeId(candidate.id) ?? buildLockKey(conversationId, peerProfileId);
		if (!allowedProfileId || !key) continue;
		const existing = map[key];
		const incomingTs = typeof candidate.lockedAt === "number" ? candidate.lockedAt : Date.now();
		if (!existing || incomingTs > existing.lockedAt) {
			map[key] = {
				id: key,
				conversationId,
				peerProfileId,
				peerDisplayName: candidate.peerDisplayName?.trim() || existing?.peerDisplayName || null,
				allowedProfileId,
				allowedProfileLabel: candidate.allowedProfileLabel?.trim() || existing?.allowedProfileLabel || null,
				lockedAt: incomingTs,
			};
			added += 1;
		}
	}
	if (added > 0) {
		writeLockMap(map);
	}
	return added;
}

export function subscribeChatProfileLocks(listener: () => void): () => void {
	if (typeof window === "undefined") {
		return () => {};
	}
	const onStorage = (e: StorageEvent) => {
		if (e.key === CHAT_PROFILE_LOCKS_STORAGE_KEY || e.key === null) {
			listener();
		}
	};
	window.addEventListener(CHAT_PROFILE_LOCKS_CHANGED_EVENT, listener);
	window.addEventListener("storage", onStorage);
	return () => {
		window.removeEventListener(CHAT_PROFILE_LOCKS_CHANGED_EVENT, listener);
		window.removeEventListener("storage", onStorage);
	};
}

export function useChatProfileLocks() {
	const [locks, setLocks] = useState<ChatProfileLock[]>(() => listChatProfileLocks());

	useEffect(() => {
		const refresh = () => setLocks(listChatProfileLocks());
		return subscribeChatProfileLocks(refresh);
	}, []);

	const getLock = useCallback(
		(target: { conversationId?: string | null; peerProfileId?: string | number | null }) => {
			void locks;
			return getChatProfileLock(target);
		},
		[locks],
	);

	return {
		locks,
		getLock,
		isLockedFor: isChatLockedForProfile,
		lockChat: setChatProfileLock,
		unlockChat: removeChatProfileLock,
		resolveOwnerLabel: resolveLockedOwnerLabel,
	};
}
