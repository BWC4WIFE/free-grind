import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { RotateCcw, X } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Outlet, useLocation } from "react-router-dom";
import { NavBar } from "../components/NavBar";
import { useCanFitDualPane } from "../hooks/useDesktopBreakpoint";
import { useAuth } from "../contexts/useAuth";
import { useApiFunctions } from "../hooks/useApiFunctions";
import { startViewerChaser } from "../services/viewerChaser";
import { GlobalSearchModal } from "../components/GlobalSearchModal";
import { useAppModePrefs } from "../utils/appModePrefs";
import {
	dismissReinstallRestorePrompt,
	pickAndRestorePersistentSnapshot,
	shouldOfferReinstallRestorePrompt,
} from "../services/persistentSnapshot";

export function ProtectedLayout() {
	const location = useLocation();
	const { t } = useTranslation();
	const queryClient = useQueryClient();
	const { userId } = useAuth();
	const apiFunctions = useApiFunctions();
	const { prefs: appModePrefs } = useAppModePrefs();

	const [isGlobalSearchOpen, setIsGlobalSearchOpen] = useState(false);
	const [showReinstallPrompt, setShowReinstallPrompt] = useState(false);
	const [isRestoringBackup, setIsRestoringBackup] = useState(false);

	useEffect(() => {
		if (userId == null) {
			setShowReinstallPrompt(false);
			return;
		}
		let cancelled = false;
		void shouldOfferReinstallRestorePrompt(userId).then((offer) => {
			if (!cancelled) {
				setShowReinstallPrompt(offer);
			}
		});
		return () => {
			cancelled = true;
		};
	}, [userId]);

	const handleDismissReinstallPrompt = () => {
		dismissReinstallRestorePrompt(userId);
		setShowReinstallPrompt(false);
	};

	const handleRestoreFromPrompt = async () => {
		if (userId == null || isRestoringBackup) return;
		setIsRestoringBackup(true);
		try {
			const result = await pickAndRestorePersistentSnapshot(userId);
			dismissReinstallRestorePrompt(userId);
			setShowReinstallPrompt(false);
			toast.success(
				`Restored ${result.rowsImported} rows and ${result.locksRestored} profile locks from ${result.sourceLabel}`,
			);
			if (result.rowsImported > 0) {
				window.location.reload();
			}
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			if (message !== "cancelled") {
				toast.error(message);
			}
		} finally {
			setIsRestoringBackup(false);
		}
	};

	useEffect(() => {
		if (userId == null || appModePrefs.fastMode) return;
		return startViewerChaser(
			apiFunctions,
			t,
			() => userId != null,
			() => void queryClient.invalidateQueries({ queryKey: ["interest", "list"] }),
		);
	}, [apiFunctions, t, userId, queryClient, appModePrefs.fastMode]);

	useEffect(() => {
		const onKeyDown = (e: KeyboardEvent) => {
			if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
				e.preventDefault();
				setIsGlobalSearchOpen((prev) => !prev);
			}
		};
		const onOpenGlobalSearch = () => {
			setIsGlobalSearchOpen(true);
		};
		window.addEventListener("keydown", onKeyDown);
		window.addEventListener("fg:open-global-search", onOpenGlobalSearch);
		return () => {
			window.removeEventListener("keydown", onKeyDown);
			window.removeEventListener("fg:open-global-search", onOpenGlobalSearch);
		};
	}, []);

    const isChatConversationRoute =
        (/^\/chat\/[^/]+$/.test(location.pathname) && location.pathname !== "/chat/albums") ||
        (location.pathname === "/chat" && new URLSearchParams(location.search).has("targetProfileId"));
	const isProfileRoute = /^\/profile\/[^/]+$/.test(location.pathname);

	// Must use the same "desktop" signal ChatPage.tsx uses for its dual-pane
	// layout (pointer/hover capability, not window width) — otherwise the two
	// can disagree (e.g. a mouse-driven window narrower than some arbitrary
	// width threshold) and this hides the navbar for a route ChatPage itself
	// never even considers "mobile fullscreen".
	const isChatDualPane = useCanFitDualPane();

	// Hide navbar on mobile/tablet for full-screen chat or profile pages.
	const shouldHideNavbar = (isChatConversationRoute || isProfileRoute) && !isChatDualPane;

	return (
		<div className="relative">
			{showReinstallPrompt ? (
				<div className="fixed inset-x-3 top-[calc(env(safe-area-inset-top)+0.5rem)] z-40 mx-auto max-w-lg rounded-2xl border border-[var(--accent)]/40 bg-[var(--surface)]/95 p-3 shadow-lg backdrop-blur">
					<div className="flex items-start gap-2.5">
						<div className="shrink-0 rounded-xl bg-[var(--accent)]/15 p-2 text-[var(--accent)]">
							<RotateCcw className="h-4 w-4" />
						</div>
						<div className="min-w-0 flex-1">
							<p className="text-xs font-semibold text-[var(--text)]">
								{t("data_backup.reinstall_prompt_title", {
									defaultValue: "Fresh install detected",
								})}
							</p>
							<p className="mt-0.5 text-[11px] leading-snug text-[var(--text-muted)]">
								{t("data_backup.reinstall_prompt_desc", {
									defaultValue: "Restore saved chats, settings, and profile locks from your external backup folder.",
								})}
							</p>
							<div className="mt-2 flex flex-wrap gap-2">
								<button
									type="button"
									disabled={isRestoringBackup}
									onClick={() => void handleRestoreFromPrompt()}
									className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-contrast)] transition hover:brightness-110 disabled:opacity-60"
								>
									{isRestoringBackup
										? t("data_backup.restoring", { defaultValue: "Restoring…" })
										: t("data_backup.restore_from_folder", { defaultValue: "Restore from Backup Folder" })}
								</button>
								<button
									type="button"
									disabled={isRestoringBackup}
									onClick={handleDismissReinstallPrompt}
									className="inline-flex h-8 items-center rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 text-xs font-medium text-[var(--text-muted)] transition hover:text-[var(--text)] disabled:opacity-60"
								>
									{t("common.dismiss", { defaultValue: "Dismiss" })}
								</button>
							</div>
						</div>
						<button
							type="button"
							onClick={handleDismissReinstallPrompt}
							aria-label="Dismiss restore prompt"
							className="shrink-0 rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
						>
							<X className="h-3.5 w-3.5" />
						</button>
					</div>
				</div>
			) : null}
			<Outlet />
			{!shouldHideNavbar ? <NavBar /> : null}
			<GlobalSearchModal isOpen={isGlobalSearchOpen} onClose={() => setIsGlobalSearchOpen(false)} />
		</div>
	);
}
