import { useState } from "react";
import { ArrowDownWideNarrow, Ban, Database, ExternalLink, Images, Languages, LayoutGrid, MapPin, Sun, Timer, Trash2, Zap } from "lucide-react";
import toast from "react-hot-toast";
import { BackToSettings } from "../../components/BackToSettings";
import { ToggleRow } from "../../components/ui/toggle-row";
import { Chip } from "../../components/ui/chip";
import { useTranslation } from "react-i18next";
import { usePreferences } from "../../contexts/PreferencesContext";
import { useSettingsHighlight } from "../../hooks/useSettingsHighlight";
import { useAppModePrefs } from "../../utils/appModePrefs";
import { getGeminiApiKey, setGeminiApiKey } from "../../services/thaiTranslate";
import {
	SKIP_BLOCK_CONFIRM_KEY,
	SKIP_DELETE_CONVERSATION_CONFIRM_KEY,
	SKIP_LINK_OPEN_CONFIRM_KEY,
	isBlockConfirmSkipped,
	isDeleteConversationConfirmSkipped,
	isLinkOpenConfirmSkipped,
} from "../../utils/blockConfirm";

const ALBUM_EXPIRATION_OPTIONS = ["INDEFINITE", "ONCE", "TEN_MINUTES", "ONE_HOUR", "ONE_DAY"] as const;

// Wake Lock support varies by webview, not by platform: WebView2 (Windows)
// and the Android/iOS system webviews support it, WebKitGTK (Linux desktop)
// doesn't — so gate on the actual API instead of assuming desktop vs. mobile.
const isKeepScreenOnSupported = typeof navigator !== "undefined" && "wakeLock" in navigator;

export function BehaviorPage() {
	const { t } = useTranslation();
	const highlightId = useSettingsHighlight();
	const {
		defaultExpiringPhotos,
		defaultAlbumExpirationType,
		openAlbumAsBottomSheet,
		sortDrawerMediaByFrequency,
		keepScreenOn,
		autoFocusLocationSearch,
		setPreferences,
	} = usePreferences();
	const albumExpirationLabels: Record<(typeof ALBUM_EXPIRATION_OPTIONS)[number], string> = {
		INDEFINITE: t("chat_drawer.expiry.unlimited", { defaultValue: "Unlimited" }),
		ONCE: t("chat_drawer.expiry.once", { defaultValue: "Once" }),
		TEN_MINUTES: t("chat_drawer.expiry.ten_minutes", { defaultValue: "10 minutes" }),
		ONE_HOUR: t("chat_drawer.expiry.one_hour", { defaultValue: "1 hour" }),
		ONE_DAY: t("chat_drawer.expiry.one_day", { defaultValue: "1 day" }),
	};
	const [confirmBeforeBlock, setConfirmBeforeBlock] = useState(() => !isBlockConfirmSkipped());
	const [geminiApiKey, setGeminiApiKeyState] = useState(() => getGeminiApiKey());
	const [confirmBeforeDeleteConversation, setConfirmBeforeDeleteConversation] = useState(
		() => !isDeleteConversationConfirmSkipped(),
	);
	const [confirmBeforeOpenLink, setConfirmBeforeOpenLink] = useState(() => !isLinkOpenConfirmSkipped());
	const { prefs: appModePrefs, setPref: setAppModePref } = useAppModePrefs();

	return (
		<section className="app-screen">
			<header className="mb-7">
				<BackToSettings />
				<h1 className="app-title mb-1">{t("settings.behavior")}</h1>
				<p className="app-subtitle">{t("behavior.subtitle")}</p>
			</header>

			<div className="grid gap-6">
				<div>
					<p className="mb-2 px-1 text-xs font-semibold uppercase tracking-widest text-[var(--text-muted)]">
						{t("behavior.performance_and_archive", { defaultValue: "Performance & Archive" })}
					</p>
					<div className="surface-card overflow-hidden divide-y divide-[var(--border)]">
						<ToggleRow
							id="behavior-fast-mode"
							highlighted={highlightId === "behavior-fast-mode"}
							icon={<Zap className="h-5 w-5" />}
							iconClass="bg-emerald-500/15 text-emerald-400"
							label={t("behavior.fast_mode", { defaultValue: "Fast Mode (Refresh on Request)" })}
							description={t("behavior.fast_mode_desc", {
								defaultValue:
									"Only refresh the Grid and Messages when you open, pull down, or tap Refresh while keeping live WebSocket messages active. Disables background timers and periodic polling.",
							})}
							checked={appModePrefs.fastMode}
							onChange={(checked) => setAppModePref("fastMode", checked)}
						/>
						<ToggleRow
							id="behavior-master-archive"
							highlighted={highlightId === "behavior-master-archive"}
							icon={<Database className="h-5 w-5" />}
							iconClass="bg-purple-500/15 text-purple-400"
							label={t("behavior.master_archive", {
								defaultValue: "Master Archive Profile (master.sqlite3)",
							})}
							description={t("behavior.master_archive_desc", {
								defaultValue:
									"Consolidate profiles, chats, albums, and snapshots across accounts into master.sqlite3 and enable cross-account provenance and global search.",
							})}
							checked={appModePrefs.masterArchiveEnabled}
							onChange={(checked) => setAppModePref("masterArchiveEnabled", checked)}
						/>
					</div>
				</div>

				<div className="surface-card overflow-hidden divide-y divide-[var(--border)]">
					<ToggleRow
						id="behavior-confirm-block"
						highlighted={highlightId === "behavior-confirm-block"}
						icon={<Ban className="h-5 w-5" />}
						iconClass="bg-red-500/15 text-red-400"
						label={t("customizability.confirm_before_block")}
						description={t("customizability.confirm_before_block_desc")}
						checked={confirmBeforeBlock}
						onChange={(checked) => {
							setConfirmBeforeBlock(checked);
							window.localStorage.setItem(SKIP_BLOCK_CONFIRM_KEY, String(!checked));
						}}
					/>
					<ToggleRow
						id="behavior-confirm-delete-conversation"
						highlighted={highlightId === "behavior-confirm-delete-conversation"}
						icon={<Trash2 className="h-5 w-5" />}
						iconClass="bg-red-500/15 text-red-400"
						label={t("customizability.confirm_before_delete_conversation")}
						description={t("customizability.confirm_before_delete_conversation_desc")}
						checked={confirmBeforeDeleteConversation}
						onChange={(checked) => {
							setConfirmBeforeDeleteConversation(checked);
							window.localStorage.setItem(SKIP_DELETE_CONVERSATION_CONFIRM_KEY, String(!checked));
						}}
					/>
					<ToggleRow
						id="behavior-confirm-open-link"
						highlighted={highlightId === "behavior-confirm-open-link"}
						icon={<ExternalLink className="h-5 w-5" />}
						iconClass="bg-red-500/15 text-red-400"
						label={t("customizability.confirm_before_open_link", { defaultValue: "Ask before opening links" })}
						description={t("customizability.confirm_before_open_link_desc", {
							defaultValue: "Show a confirmation before opening a link tapped inside a chat message.",
						})}
						checked={confirmBeforeOpenLink}
						onChange={(checked) => {
							setConfirmBeforeOpenLink(checked);
							window.localStorage.setItem(SKIP_LINK_OPEN_CONFIRM_KEY, String(!checked));
						}}
					/>
				</div>

				<div>
					<p className="mb-2 px-1 text-xs font-semibold uppercase tracking-widest text-[var(--text-muted)]">{t("behavior.disappearing_media")}</p>
					<div className="surface-card overflow-hidden divide-y divide-[var(--border)]">
						<ToggleRow
							id="behavior-default-expiring-photos"
							highlighted={highlightId === "behavior-default-expiring-photos"}
							icon={<Timer className="h-5 w-5" />}
							iconClass="bg-violet-500/15 text-violet-400"
							label={t("behavior.default_expiring_photos")}
							description={t("behavior.default_expiring_photos_desc")}
							checked={defaultExpiringPhotos}
							onChange={(checked) => void setPreferences({ defaultExpiringPhotos: checked })}
						/>
						<div
							id="behavior-default-album-expiration"
							className={`flex items-start gap-3 px-4 py-3.5 ${highlightId === "behavior-default-album-expiration" ? "animate-settings-highlight" : ""}`}
						>
							<div className="rounded-2xl p-2.5 shrink-0 bg-violet-500/15 text-violet-400">
								<Images className="h-5 w-5" />
							</div>
							<div className="min-w-0 flex-1">
								<p className="text-sm font-semibold">{t("behavior.default_album_expiration")}</p>
								<p className="mt-0.5 text-xs text-[var(--text-muted)]">{t("behavior.default_album_expiration_desc")}</p>
								<div className="mt-3 flex flex-wrap gap-2">
									{ALBUM_EXPIRATION_OPTIONS.map((option) => (
										<Chip
											key={option}
											selected={defaultAlbumExpirationType === option}
											onClick={() => void setPreferences({ defaultAlbumExpirationType: option })}
										>
											{albumExpirationLabels[option]}
										</Chip>
									))}
								</div>
							</div>
						</div>
					</div>
				</div>

				<div>
					<p className="mb-2 px-1 text-xs font-semibold uppercase tracking-widest text-[var(--text-muted)]">{t("behavior.album_viewing")}</p>
					<div className="surface-card overflow-hidden divide-y divide-[var(--border)]">
						<ToggleRow
							id="behavior-open-album-as-bottom-sheet"
							highlighted={highlightId === "behavior-open-album-as-bottom-sheet"}
							icon={<LayoutGrid className="h-5 w-5" />}
							iconClass="bg-violet-500/15 text-violet-400"
							label={t("behavior.open_album_as_bottom_sheet")}
							description={t("behavior.open_album_as_bottom_sheet_desc")}
							checked={openAlbumAsBottomSheet}
							onChange={(checked) => void setPreferences({ openAlbumAsBottomSheet: checked })}
						/>
					</div>
				</div>

				<div>
					<p className="mb-2 px-1 text-xs font-semibold uppercase tracking-widest text-[var(--text-muted)]">{t("behavior.media_drawer")}</p>
					<div className="surface-card overflow-hidden divide-y divide-[var(--border)]">
						<ToggleRow
							id="behavior-sort-drawer-media-by-frequency"
							highlighted={highlightId === "behavior-sort-drawer-media-by-frequency"}
							icon={<ArrowDownWideNarrow className="h-5 w-5" />}
							iconClass="bg-violet-500/15 text-violet-400"
							label={t("behavior.sort_drawer_media_by_frequency")}
							description={t("behavior.sort_drawer_media_by_frequency_desc")}
							checked={sortDrawerMediaByFrequency}
							onChange={(checked) => void setPreferences({ sortDrawerMediaByFrequency: checked })}
						/>
					</div>
				</div>

				<div>
					<p className="mb-2 px-1 text-xs font-semibold uppercase tracking-widest text-[var(--text-muted)]">{t("behavior.location")}</p>
					<div className="surface-card overflow-hidden divide-y divide-[var(--border)]">
						<ToggleRow
							id="behavior-auto-focus-location-search"
							highlighted={highlightId === "behavior-auto-focus-location-search"}
							icon={<MapPin className="h-5 w-5" />}
							iconClass="bg-rose-500/15 text-rose-400"
							label={t("behavior.auto_focus_location_search")}
							description={t("behavior.auto_focus_location_search_desc")}
							checked={autoFocusLocationSearch}
							onChange={(checked) => void setPreferences({ autoFocusLocationSearch: checked })}
						/>
					</div>
				</div>

				{isKeepScreenOnSupported && (
					<div>
						<p className="mb-2 px-1 text-xs font-semibold uppercase tracking-widest text-[var(--text-muted)]">{t("behavior.display")}</p>
						<div className="surface-card overflow-hidden divide-y divide-[var(--border)]">
							<ToggleRow
								id="behavior-keep-screen-on"
								highlighted={highlightId === "behavior-keep-screen-on"}
								icon={<Sun className="h-5 w-5" />}
								iconClass="bg-amber-500/15 text-amber-400"
								label={t("behavior.keep_screen_on")}
								description={t("behavior.keep_screen_on_desc")}
								checked={keepScreenOn}
								onChange={(checked) => void setPreferences({ keepScreenOn: checked })}
							/>
						</div>
					</div>
				)}

				<div>
					<p className="mb-2 px-1 text-xs font-semibold uppercase tracking-widest text-[var(--text-muted)]">
						{t("behavior.translation_section", { defaultValue: "Chat Translation" })}
					</p>
					<div className="surface-card p-4 space-y-3">
						<div className="flex items-start gap-3">
							<div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-500/15 text-blue-400">
								<Languages className="h-5 w-5" />
							</div>
							<div className="min-w-0 flex-1">
								<p className="text-sm font-medium text-[var(--text)]">
									{t("behavior.gemini_api_key", { defaultValue: "Gemini API Key (Optional)" })}
								</p>
								<p className="mt-0.5 text-xs text-[var(--text-muted)]">
									{t("behavior.gemini_api_key_desc", {
										defaultValue:
											"Google Translate works automatically with no key. Add a Gemini API key for natural conversational Thai ↔ English translation (falls back to Google Translate if unavailable).",
									})}
								</p>
							</div>
						</div>
						<div className="flex items-center gap-2">
							<input
								type="password"
								value={geminiApiKey}
								onChange={(e) => setGeminiApiKeyState(e.target.value)}
								placeholder={t("behavior.gemini_api_key_placeholder", { defaultValue: "AIza..." })}
								autoComplete="off"
								className="h-9 flex-1 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 text-xs text-[var(--text)] placeholder-[var(--text-muted)] outline-none focus:border-[var(--accent)]"
							/>
							<button
								type="button"
								onClick={() => {
									setGeminiApiKey(geminiApiKey);
									toast.success(
										geminiApiKey.trim()
											? t("behavior.gemini_api_key_saved", { defaultValue: "Gemini API key saved" })
											: t("behavior.gemini_api_key_cleared", { defaultValue: "Gemini API key cleared" }),
									);
								}}
								className="h-9 rounded-lg bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-contrast)] transition hover:brightness-110"
							>
								{t("common.save", { defaultValue: "Save" })}
							</button>
							{geminiApiKey.trim().length > 0 && (
								<button
									type="button"
									onClick={() => {
										setGeminiApiKeyState("");
										setGeminiApiKey("");
										toast.success(t("behavior.gemini_api_key_cleared", { defaultValue: "Gemini API key cleared" }));
									}}
									className="h-9 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 text-xs font-medium text-[var(--text-muted)] transition hover:text-[var(--text)]"
								>
									{t("common.clear", { defaultValue: "Clear" })}
								</button>
							)}
						</div>
					</div>
				</div>
			</div>
		</section>
	);
}
