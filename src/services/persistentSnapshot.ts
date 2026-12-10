import { isTauri } from "@tauri-apps/api/core";
import { appCacheDir, join } from "@tauri-apps/api/path";
import {
	BaseDirectory,
	exists as fsExists,
	mkdir,
	readTextFile,
	remove,
	writeFile as writeFsFile,
	writeTextFile,
} from "@tauri-apps/plugin-fs";
import { platform } from "@tauri-apps/plugin-os";
import {
	AndroidFs,
	AndroidPublicGeneralPurposeDir,
	AndroidUriPermissionState,
	type AndroidFsUri,
} from "tauri-plugin-android-fs-api";
import {
	BACKUP_CATEGORY_IDS,
	cleanupTempFile,
	exportSqliteDbToFile,
	importBackupFile,
	inspectBackupFile,
	newExportTempPath,
	readFileInChunks,
} from "./backupRestore";
import * as chatDb from "./chatDb";
import {
	exportChatProfileLocksForBackup,
	mergeChatProfileLocksFromBackup,
} from "./chatProfileLocks";
import { readAppModePrefs, writeAppModePrefs, type AppModePrefs } from "../utils/appModePrefs";
import {
	CHAT_NOTIFICATIONS_ENABLED_KEY,
	FOREGROUND_NOTIFICATIONS_ENABLED_KEY,
	TAP_NOTIFICATIONS_ENABLED_KEY,
	isChatNotificationsEnabled,
	isForegroundNotificationsEnabled,
	isTapNotificationsEnabled,
	syncNotificationSettingsToNative,
} from "../utils/notificationSettings";
import { appLog } from "../utils/logger";

const CONFIG_STORAGE_KEY = "fg-persistent-backup-config-v1";
const RESTORE_PROMPT_DISMISSED_PREFIX = "fg-reinstall-restore-dismissed-";
const MIN_AUTO_SNAPSHOT_INTERVAL_MS = 5 * 60 * 1000;
const BACKUP_SUBDIR = "FreeGrind/Backups";
const PREFS_FILENAME = "freegrind-prefs.json";

export interface PersistentBackupConfig {
	enabled: boolean;
	androidDirUri: AndroidFsUri | null;
	folderLabel: string | null;
	lastSnapshotAt: number | null;
}

const DEFAULT_CONFIG: PersistentBackupConfig = {
	enabled: false,
	androidDirUri: null,
	folderLabel: null,
	lastSnapshotAt: null,
};

interface PreferencesSnapshot {
	schemaVersion: 1;
	savedAt: number;
	ownerUserId: number;
	appModePrefs: AppModePrefs;
	chatProfileLocks: unknown[];
	notificationSettings: {
		chatEnabled: boolean;
		tapsEnabled: boolean;
		foregroundEnabled: boolean;
	};
}

let autoSnapshotInFlight: Promise<boolean> | null = null;
let lastAttemptedAutoSnapshotAt = 0;

function getOs(): string {
	if (!isTauri()) return "web";
	try {
		return platform();
	} catch {
		return "web";
	}
}

export function profileSnapshotFileName(userId: number): string {
	return `freegrind-profile-${userId}.sqlite3`;
}

export function readPersistentBackupConfig(): PersistentBackupConfig {
	if (typeof window === "undefined") {
		return { ...DEFAULT_CONFIG };
	}
	try {
		const raw = window.localStorage.getItem(CONFIG_STORAGE_KEY);
		if (!raw) return { ...DEFAULT_CONFIG };
		const parsed = JSON.parse(raw) as Partial<PersistentBackupConfig> | null;
		return {
			enabled: Boolean(parsed?.enabled),
			androidDirUri: parsed?.androidDirUri ?? null,
			folderLabel: typeof parsed?.folderLabel === "string" ? parsed.folderLabel : null,
			lastSnapshotAt: typeof parsed?.lastSnapshotAt === "number" ? parsed.lastSnapshotAt : null,
		};
	} catch {
		return { ...DEFAULT_CONFIG };
	}
}

export function writePersistentBackupConfig(next: PersistentBackupConfig): PersistentBackupConfig {
	if (typeof window !== "undefined") {
		try {
			window.localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(next));
		} catch {
			// Ignore storage quota errors.
		}
	}
	return next;
}

function buildPrefsSnapshot(userId: number): PreferencesSnapshot {
	return {
		schemaVersion: 1,
		savedAt: Date.now(),
		ownerUserId: userId,
		appModePrefs: readAppModePrefs(),
		chatProfileLocks: exportChatProfileLocksForBackup(),
		notificationSettings: {
			chatEnabled: isChatNotificationsEnabled(),
			tapsEnabled: isTapNotificationsEnabled(),
			foregroundEnabled: isForegroundNotificationsEnabled(),
		},
	};
}

function applyPrefsSnapshot(rawText: string): { locksRestored: number } {
	try {
		const parsed = JSON.parse(rawText) as Partial<PreferencesSnapshot> | null;
		if (!parsed || typeof parsed !== "object") {
			return { locksRestored: 0 };
		}
		if (parsed.appModePrefs) {
			writeAppModePrefs(parsed.appModePrefs);
		}
		if (parsed.notificationSettings && typeof window !== "undefined") {
			window.localStorage.setItem(
				CHAT_NOTIFICATIONS_ENABLED_KEY,
				String(parsed.notificationSettings.chatEnabled ?? true),
			);
			window.localStorage.setItem(
				TAP_NOTIFICATIONS_ENABLED_KEY,
				String(parsed.notificationSettings.tapsEnabled ?? true),
			);
			window.localStorage.setItem(
				FOREGROUND_NOTIFICATIONS_ENABLED_KEY,
				String(parsed.notificationSettings.foregroundEnabled ?? true),
			);
			syncNotificationSettingsToNative();
		}
		const locksRestored = mergeChatProfileLocksFromBackup(parsed.chatProfileLocks);
		return { locksRestored };
	} catch {
		return { locksRestored: 0 };
	}
}

async function replaceAndroidSafFile(
	dirUri: AndroidFsUri,
	fileName: string,
	mimeType: string,
	writerFn: (writable: WritableStream<Uint8Array>) => Promise<void>,
): Promise<void> {
	const entries = await AndroidFs.readDir(dirUri);
	const oldMatches = entries.filter((entry) => entry.type === "File" && entry.name === fileName);
	const tempName = `${fileName}.tmp`;
	for (const staleTmp of entries.filter((entry) => entry.type === "File" && entry.name === tempName)) {
		await AndroidFs.removeFile(staleTmp.uri).catch(() => {});
	}

	const tempUri = await AndroidFs.createNewFile(dirUri, tempName, mimeType);
	try {
		const writable = await AndroidFs.openWriteFileStream(tempUri);
		await writerFn(writable);
		for (const oldFile of oldMatches) {
			await AndroidFs.removeFile(oldFile.uri).catch(() => {});
		}
		await AndroidFs.renameFile(tempUri, fileName);
	} catch (error) {
		await AndroidFs.removeFile(tempUri).catch(() => {});
		throw error;
	}
}

export async function pickPersistentBackupFolder(): Promise<PersistentBackupConfig | null> {
	const current = readPersistentBackupConfig();
	const os = getOs();
	if (os === "android") {
		const dirUri = await AndroidFs.showOpenDirPicker({ localOnly: true });
		if (!dirUri) {
			return null;
		}
		await AndroidFs.persistPickerUriPermission(dirUri);
		const label = await AndroidFs.getName(dirUri).catch(() => "Selected Folder");
		return writePersistentBackupConfig({
			...current,
			enabled: true,
			androidDirUri: dirUri,
			folderLabel: label,
		});
	}

	const defaultLabel = os === "ios" ? "Files → Free Grind/Backups" : "Downloads/FreeGrind/Backups";
	return writePersistentBackupConfig({
		...current,
		enabled: true,
		folderLabel: defaultLabel,
	});
}

export async function savePersistentSnapshot(userId: number): Promise<{ destination: string }> {
	if (!isTauri()) {
		throw new Error("Persistent folder snapshots require the installed app.");
	}
	const os = getOs();
	const sqliteFileName = profileSnapshotFileName(userId);
	const prefsJson = JSON.stringify(buildPrefsSnapshot(userId), null, 2);
	const config = readPersistentBackupConfig();

	if (os === "android") {
		const tempPath = await newExportTempPath("sqlite3");
		try {
			await exportSqliteDbToFile(chatDb.getActiveChatDbFileName(), userId, tempPath);

			let dirUri = config.androidDirUri;
			if (dirUri) {
				const valid = await AndroidFs.checkPersistedPickerUriPermission(
					dirUri,
					AndroidUriPermissionState.ReadAndWrite,
				).catch(() => false);
				if (!valid) {
					dirUri = null;
				}
			}

			if (dirUri) {
				await replaceAndroidSafFile(dirUri, sqliteFileName, "application/x-sqlite3", async (writable) => {
					const writer = writable.getWriter();
					try {
						for await (const chunk of readFileInChunks(tempPath)) {
							await writer.write(chunk);
						}
						await writer.close();
					} catch (error) {
						await writer.abort(error).catch(() => {});
						throw error;
					}
				});

				const prefsBytes = new TextEncoder().encode(prefsJson);
				await replaceAndroidSafFile(dirUri, PREFS_FILENAME, "application/json", async (writable) => {
					const writer = writable.getWriter();
					try {
						await writer.write(prefsBytes);
						await writer.close();
					} catch (error) {
						await writer.abort(error).catch(() => {});
						throw error;
					}
				});

				writePersistentBackupConfig({ ...config, lastSnapshotAt: Date.now() });
				return { destination: config.folderLabel || "Selected Folder" };
			}

			// Fallback when user hasn't picked a SAF directory yet: write rolling public backup into Downloads/FreeGrind/Backups.
			const stampedSqlite = `FreeGrind/Backups/${sqliteFileName}`;
			const publicUri = await AndroidFs.createNewPublicFile(
				AndroidPublicGeneralPurposeDir.Download,
				stampedSqlite,
				"application/x-sqlite3",
				{ isPending: true },
			);
			try {
				const writable = await AndroidFs.openWriteFileStream(publicUri);
				const writer = writable.getWriter();
				try {
					for await (const chunk of readFileInChunks(tempPath)) {
						await writer.write(chunk);
					}
					await writer.close();
				} catch (error) {
					await writer.abort(error).catch(() => {});
					throw error;
				}
				await AndroidFs.setPublicFilePending(publicUri, false);
				await AndroidFs.scanPublicFile(publicUri);
			} catch (error) {
				await AndroidFs.removeFile(publicUri).catch(() => {});
				throw error;
			}

			writePersistentBackupConfig({ ...config, lastSnapshotAt: Date.now() });
			return { destination: "Downloads/FreeGrind/Backups" };
		} finally {
			await cleanupTempFile(tempPath);
		}
	}

	const relSqlite = `${BACKUP_SUBDIR}/${sqliteFileName}`;
	const relPrefs = `${BACKUP_SUBDIR}/${PREFS_FILENAME}`;
	const baseDir = os === "ios" ? BaseDirectory.Document : BaseDirectory.Download;
	await mkdir(BACKUP_SUBDIR, { baseDir, recursive: true });
	await exportSqliteDbToFile(chatDb.getActiveChatDbFileName(), userId, relSqlite);
	await writeTextFile(relPrefs, prefsJson, { baseDir });
	writePersistentBackupConfig({ ...config, lastSnapshotAt: Date.now() });
	return {
		destination: os === "ios" ? "Files → Free Grind/Backups" : "Downloads/FreeGrind/Backups",
	};
}

export function scheduleAutoSnapshot(userId: number | null): void {
	if (userId == null || !isTauri()) return;
	const config = readPersistentBackupConfig();
	if (!config.enabled) return;
	if (getOs() === "android" && !config.androidDirUri) return;

	const now = Date.now();
	if (
		autoSnapshotInFlight != null ||
		now - lastAttemptedAutoSnapshotAt < MIN_AUTO_SNAPSHOT_INTERVAL_MS
	) {
		return;
	}

	lastAttemptedAutoSnapshotAt = now;
	autoSnapshotInFlight = savePersistentSnapshot(userId)
		.then(() => true)
		.catch((error) => {
			appLog.warn("[persistent-snapshot] auto-snapshot failed", error);
			return false;
		})
		.finally(() => {
			autoSnapshotInFlight = null;
		});
}

async function copyAndroidStreamToTemp(uri: AndroidFsUri, ext: string): Promise<string> {
	await mkdir("backup-tmp", { baseDir: BaseDirectory.AppCache, recursive: true });
	const destPath = await join(await appCacheDir(), "backup-tmp", `restore-${crypto.randomUUID()}.${ext}`);
	const stream = await AndroidFs.openReadFileStream(uri);
	await writeFsFile(destPath, stream);
	return destPath;
}

async function readAndroidStreamText(uri: AndroidFsUri): Promise<string> {
	const stream = await AndroidFs.openReadFileStream(uri);
	const reader = stream.getReader();
	const chunks: Uint8Array[] = [];
	while (true) {
		const { done, value } = await reader.read();
		if (done) break;
		if (value) chunks.push(value);
	}
	const total = chunks.reduce((sum, c) => sum + c.byteLength, 0);
	const merged = new Uint8Array(total);
	let offset = 0;
	for (const chunk of chunks) {
		merged.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return new TextDecoder().decode(merged);
}

export async function pickAndRestorePersistentSnapshot(
	userId: number,
): Promise<{ rowsImported: number; locksRestored: number; sourceLabel: string }> {
	if (!isTauri()) {
		throw new Error("Restore from backup folder requires the installed app.");
	}
	const os = getOs();

	if (os === "android") {
		const dirUri = await AndroidFs.showOpenDirPicker({ localOnly: true });
		if (!dirUri) {
			throw new Error("cancelled");
		}
		await AndroidFs.persistPickerUriPermission(dirUri);
		const label = await AndroidFs.getName(dirUri).catch(() => "Selected Folder");
		const entries = await AndroidFs.readDir(dirUri);

		const targetSqlite = profileSnapshotFileName(userId);
		const backupEntry =
			entries.find((e) => e.type === "File" && e.name === targetSqlite) ??
			entries.find(
				(e) =>
					e.type === "File" &&
					(e.name.endsWith(".sqlite3") || e.name.endsWith(".zip")) &&
					!e.name.endsWith(".tmp"),
			);
		const prefsEntry = entries.find((e) => e.type === "File" && e.name === PREFS_FILENAME);

		let locksRestored = 0;
		if (prefsEntry) {
			const prefsText = await readAndroidStreamText(prefsEntry.uri);
			locksRestored = applyPrefsSnapshot(prefsText).locksRestored;
		}

		let rowsImported = 0;
		if (backupEntry) {
			const ext = backupEntry.name.endsWith(".zip") ? "zip" : "sqlite3";
			const tempPath = await copyAndroidStreamToTemp(backupEntry.uri, ext);
			try {
				const inspection = await inspectBackupFile(tempPath, userId);
				if (!inspection.ok) {
					throw new Error(
						inspection.error === "wrong_owner"
							? "Backup in that folder belongs to a different profile."
							: "Selected backup file is not a valid Free Grind backup.",
					);
				}
				const result = await importBackupFile(
					chatDb.getActiveChatDbFileName(),
					userId,
					tempPath,
					inspection.categories.length > 0 ? inspection.categories : BACKUP_CATEGORY_IDS,
					undefined,
					backupEntry.name,
				);
				if (!result.ok) {
					throw new Error("Backup import failed.");
				}
				rowsImported = result.rowsImported;
			} finally {
				await cleanupTempFile(tempPath);
			}
		}

		if (!backupEntry && !prefsEntry) {
			throw new Error(`No Free Grind backup found inside "${label}".`);
		}

		writePersistentBackupConfig({
			enabled: true,
			androidDirUri: dirUri,
			folderLabel: label,
			lastSnapshotAt: Date.now(),
		});

		return { rowsImported, locksRestored, sourceLabel: label };
	}

	const baseDir = os === "ios" ? BaseDirectory.Document : BaseDirectory.Download;
	const sqliteFile = profileSnapshotFileName(userId);
	const relSqlite = `${BACKUP_SUBDIR}/${sqliteFile}`;
	const relPrefs = `${BACKUP_SUBDIR}/${PREFS_FILENAME}`;
	let locksRestored = 0;
	let rowsImported = 0;

	if (await fsExists(relPrefs, { baseDir }).catch(() => false)) {
		const rawPrefs = await readTextFile(relPrefs, { baseDir });
		locksRestored = applyPrefsSnapshot(rawPrefs).locksRestored;
	}

	if (await fsExists(relSqlite, { baseDir }).catch(() => false)) {
		const inspection = await inspectBackupFile(relSqlite, userId);
		if (inspection.ok) {
			const result = await importBackupFile(
				chatDb.getActiveChatDbFileName(),
				userId,
				relSqlite,
				inspection.categories.length > 0 ? inspection.categories : BACKUP_CATEGORY_IDS,
				undefined,
				sqliteFile,
			);
			if (result.ok) {
				rowsImported = result.rowsImported;
			}
		}
	}

	if (rowsImported === 0 && locksRestored === 0) {
		throw new Error(`No persistent backup found in ${BACKUP_SUBDIR}.`);
	}

	return {
		rowsImported,
		locksRestored,
		sourceLabel: os === "ios" ? "Files → Free Grind/Backups" : "Downloads/FreeGrind/Backups",
	};
}

export async function shouldOfferReinstallRestorePrompt(userId: number | null): Promise<boolean> {
	if (userId == null || !isTauri() || typeof window === "undefined") {
		return false;
	}
	if (window.localStorage.getItem(`${RESTORE_PROMPT_DISMISSED_PREFIX}${userId}`) === "1") {
		return false;
	}
	try {
		const conversations = await chatDb.listConversations({ includeArchived: true });
		if (conversations.length > 0) {
			// Active install already has conversations locally — never nag.
			window.localStorage.setItem(`${RESTORE_PROMPT_DISMISSED_PREFIX}${userId}`, "1");
			return false;
		}
		if (exportChatProfileLocksForBackup().length > 0) {
			return false;
		}
		// Only prompt automatically on Android (or Desktop/iOS if a backup snapshot file actually exists).
		const os = getOs();
		if (os === "android") {
			return true;
		}
		const baseDir = os === "ios" ? BaseDirectory.Document : BaseDirectory.Download;
		return await fsExists(`${BACKUP_SUBDIR}/${profileSnapshotFileName(userId)}`, { baseDir }).catch(
			() => false,
		);
	} catch {
		return false;
	}
}

export function dismissReinstallRestorePrompt(userId: number | null): void {
	if (userId == null || typeof window === "undefined") return;
	try {
		window.localStorage.setItem(`${RESTORE_PROMPT_DISMISSED_PREFIX}${userId}`, "1");
	} catch {
		// Ignore storage failures.
	}
}

export async function removeOldFileIgnoreMissing(path: string): Promise<void> {
	await remove(path).catch(() => {});
}
