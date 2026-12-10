import { useCallback, useEffect, useState } from "react";
import { BatteryCharging, Bell, BellRing, CheckCircle2, Flame, MessageCircle, RefreshCw, ShieldAlert } from "lucide-react";
import toast from "react-hot-toast";
import { BackToSettings } from "../../components/BackToSettings";
import { ToggleRow } from "../../components/ui/toggle-row";
import { useTranslation } from "react-i18next";
import { useSettingsHighlight } from "../../hooks/useSettingsHighlight";
import { useAuth } from "../../contexts/useAuth";
import { useApi } from "../../hooks/useApi";
import {
	CHAT_NOTIFICATIONS_ENABLED_KEY,
	FOREGROUND_NOTIFICATIONS_ENABLED_KEY,
	TAP_NOTIFICATIONS_ENABLED_KEY,
	checkSystemNotificationPermission,
	isAndroidBatteryOptimizationIgnored,
	isAndroidNotifBridgePresent,
	isChatNotificationsEnabled,
	isForegroundNotificationsEnabled,
	isTapNotificationsEnabled,
	openSystemNotificationSettings,
	refreshAndroidFcmToken,
	requestAndroidBatteryOptimizationExemption,
	requestSystemNotificationPermission,
	sendTestSystemNotification,
	syncNotificationSettingsToNative,
} from "../../utils/notificationSettings";

const PUSH_TOKEN_STORAGE_KEY = "fg-fcm-token";
const PUSH_TOKEN_SYNCED_STORAGE_KEY = "fg-fcm-token-synced";

export function NotificationsPage() {
	const { t } = useTranslation();
	const highlightId = useSettingsHighlight();
	const { userId } = useAuth();
	const { callMethod, asAppError } = useApi();
	const isAndroidBridge = isAndroidNotifBridgePresent();
	const [chatEnabled, setChatEnabled] = useState(() => isChatNotificationsEnabled());
	const [tapsEnabled, setTapsEnabled] = useState(() => isTapNotificationsEnabled());
	const [foregroundEnabled, setForegroundEnabled] = useState(() => isForegroundNotificationsEnabled());
	const [permissionGranted, setPermissionGranted] = useState<boolean | null>(null);
	const [batteryUnrestricted, setBatteryUnrestricted] = useState<boolean | null>(() =>
		isAndroidBatteryOptimizationIgnored(),
	);
	const [fcmToken, setFcmToken] = useState<string | null>(() =>
		typeof window !== "undefined" ? window.localStorage.getItem(PUSH_TOKEN_STORAGE_KEY) : null,
	);
	const [fcmSyncedMarker, setFcmSyncedMarker] = useState<string | null>(() =>
		typeof window !== "undefined" ? window.localStorage.getItem(PUSH_TOKEN_SYNCED_STORAGE_KEY) : null,
	);
	const [isSyncingPush, setIsSyncingPush] = useState(false);

	const refreshHealth = useCallback(async () => {
		const granted = await checkSystemNotificationPermission();
		setPermissionGranted(granted);
		setBatteryUnrestricted(isAndroidBatteryOptimizationIgnored());
		if (typeof window !== "undefined") {
			setFcmToken(window.localStorage.getItem(PUSH_TOKEN_STORAGE_KEY));
			setFcmSyncedMarker(window.localStorage.getItem(PUSH_TOKEN_SYNCED_STORAGE_KEY));
		}
	}, []);

	useEffect(() => {
		void refreshHealth();
		const onFocus = () => {
			void refreshHealth();
		};
		const onFcmToken = (event: Event) => {
			const token = (event as CustomEvent<{ token?: string }>).detail?.token;
			if (token) {
				setFcmToken(token);
			}
			void refreshHealth();
		};
		window.addEventListener("focus", onFocus);
		window.addEventListener("fg:fcm-token", onFcmToken as EventListener);
		return () => {
			window.removeEventListener("focus", onFocus);
			window.removeEventListener("fg:fcm-token", onFcmToken as EventListener);
		};
	}, [refreshHealth]);

	const setFlag = (key: string, value: boolean) => {
		window.localStorage.setItem(key, String(value));
		syncNotificationSettingsToNative();
	};

	const handleRequestPermission = async () => {
		const granted = await requestSystemNotificationPermission();
		setPermissionGranted(granted);
		if (granted) {
			toast.success("Notification permission enabled.");
		} else {
			openSystemNotificationSettings();
			toast("Enable Notifications in Android system settings.");
		}
	};

	const handleSyncPushToken = async () => {
		setIsSyncingPush(true);
		try {
			if (isAndroidBridge) {
				refreshAndroidFcmToken();
				await new Promise((resolve) => setTimeout(resolve, 600));
			}
			const latest =
				typeof window !== "undefined"
					? window.localStorage.getItem(PUSH_TOKEN_STORAGE_KEY)
					: fcmToken;
			if (!latest) {
				toast.error("No FCM push token received from Google Play Services yet.");
				return;
			}
			setFcmToken(latest);
			if (userId != null) {
				await callMethod("sync_push_token", { token: latest });
				const marker = `${latest}::${userId}`;
				window.localStorage.setItem(PUSH_TOKEN_SYNCED_STORAGE_KEY, marker);
				setFcmSyncedMarker(marker);
				toast.success("Push token synced for background notifications.");
			}
		} catch (error) {
			const appErr = asAppError(error);
			toast.error(appErr?.prettyMessage || "Failed to sync push token.");
		} finally {
			setIsSyncingPush(false);
		}
	};

	const handleTestNotification = async () => {
		const granted = await checkSystemNotificationPermission();
		if (!granted) {
			toast.error("Grant notification permission first.");
			return;
		}
		const ok = await sendTestSystemNotification();
		if (ok) {
			toast.success("Test notification sent.");
		} else {
			toast.error("Could not post test notification — check Android notification settings.");
		}
	};

	const isFcmSyncedForUser =
		Boolean(fcmToken) && userId != null && fcmSyncedMarker === `${fcmToken}::${userId}`;

	return (
		<section className="app-screen">
			<header className="mb-7">
				<BackToSettings />
				<h1 className="app-title mb-1">{t("settings.notifications")}</h1>
				<p className="app-subtitle">{t("notifications_page.subtitle")}</p>
			</header>

			<div className="grid gap-6">
				<div className="surface-card overflow-hidden divide-y divide-[var(--border)]">
					<ToggleRow
						id="notif-chat-enabled"
						highlighted={highlightId === "notif-chat-enabled"}
						icon={<MessageCircle className="h-5 w-5" />}
						iconClass="bg-blue-500/15 text-blue-400"
						label={t("notifications_page.chat_enabled")}
						description={t("notifications_page.chat_enabled_desc")}
						checked={chatEnabled}
						onChange={(checked) => {
							setChatEnabled(checked);
							setFlag(CHAT_NOTIFICATIONS_ENABLED_KEY, checked);
						}}
					/>
					<ToggleRow
						id="notif-taps-enabled"
						highlighted={highlightId === "notif-taps-enabled"}
						icon={<Flame className="h-5 w-5" />}
						iconClass="bg-orange-500/15 text-orange-400"
						label={t("notifications_page.taps_enabled")}
						description={t("notifications_page.taps_enabled_desc")}
						checked={tapsEnabled}
						onChange={(checked) => {
							setTapsEnabled(checked);
							setFlag(TAP_NOTIFICATIONS_ENABLED_KEY, checked);
						}}
					/>
					<ToggleRow
						id="notif-foreground"
						highlighted={highlightId === "notif-foreground"}
						icon={<Bell className="h-5 w-5" />}
						iconClass="bg-[var(--surface-2)] text-[var(--text-muted)]"
						label={t("notifications_page.foreground")}
						description={t("notifications_page.foreground_desc")}
						checked={foregroundEnabled}
						onChange={(checked) => {
							setForegroundEnabled(checked);
							setFlag(FOREGROUND_NOTIFICATIONS_ENABLED_KEY, checked);
						}}
					/>
				</div>

				<div>
					<p className="mb-2 px-1 text-xs font-semibold uppercase tracking-widest text-[var(--text-muted)]">
						Push Delivery Health
					</p>
					<div className="surface-card overflow-hidden divide-y divide-[var(--border)]">
						<div className="flex items-center justify-between gap-3 px-4 py-3.5">
							<div className="flex items-center gap-3 min-w-0">
								<div className={`rounded-2xl p-2.5 shrink-0 ${permissionGranted ? "bg-emerald-500/15 text-emerald-400" : "bg-amber-500/15 text-amber-400"}`}>
									{permissionGranted ? <CheckCircle2 className="h-5 w-5" /> : <ShieldAlert className="h-5 w-5" />}
								</div>
								<div className="min-w-0">
									<p className="text-sm font-semibold">System Notification Permission</p>
									<p className="text-xs text-[var(--text-muted)]">
										{permissionGranted == null
											? "Checking…"
											: permissionGranted
												? "Granted"
												: "Blocked or not granted yet — required for background & lock-screen alerts."}
									</p>
								</div>
							</div>
							{permissionGranted === false ? (
								<button
									type="button"
									onClick={() => void handleRequestPermission()}
									className="shrink-0 rounded-lg border border-[var(--accent)] bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-contrast)]"
								>
									Allow
								</button>
							) : isAndroidBridge ? (
								<button
									type="button"
									onClick={openSystemNotificationSettings}
									className="shrink-0 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-1.5 text-xs font-semibold"
								>
									System Settings
								</button>
							) : null}
						</div>

						{isAndroidBridge ? (
							<>
								<div className="flex items-center justify-between gap-3 px-4 py-3.5">
									<div className="flex items-center gap-3 min-w-0">
										<div className={`rounded-2xl p-2.5 shrink-0 ${batteryUnrestricted ? "bg-emerald-500/15 text-emerald-400" : "bg-amber-500/15 text-amber-400"}`}>
											<BatteryCharging className="h-5 w-5" />
										</div>
										<div className="min-w-0">
											<p className="text-sm font-semibold">Background Battery Access</p>
											<p className="text-xs text-[var(--text-muted)]">
												{batteryUnrestricted
													? "Unrestricted (Doze will not delay FCM push delivery)"
													: "Restricted — OEM battery savers can delay or suppress push when the app is closed."}
											</p>
										</div>
									</div>
									{!batteryUnrestricted ? (
										<button
											type="button"
											onClick={() => {
												requestAndroidBatteryOptimizationExemption();
											}}
											className="shrink-0 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-1.5 text-xs font-semibold hover:border-[var(--accent)]"
										>
											Unrestrict
										</button>
									) : null}
								</div>

								<div className="flex items-center justify-between gap-3 px-4 py-3.5">
									<div className="flex items-center gap-3 min-w-0">
										<div className={`rounded-2xl p-2.5 shrink-0 ${isFcmSyncedForUser ? "bg-emerald-500/15 text-emerald-400" : "bg-amber-500/15 text-amber-400"}`}>
											<RefreshCw className={`h-5 w-5 ${isSyncingPush ? "animate-spin" : ""}`} />
										</div>
										<div className="min-w-0">
											<p className="text-sm font-semibold">Android Push Registration (FCM)</p>
											<p className="text-xs text-[var(--text-muted)]">
												{isFcmSyncedForUser
													? "Token registered with your active account"
													: fcmToken
														? "Token present on device, pending account sync"
														: "Waiting for Firebase token registration"}
											</p>
										</div>
									</div>
									<button
										type="button"
										disabled={isSyncingPush}
										onClick={() => void handleSyncPushToken()}
										className="shrink-0 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-1.5 text-xs font-semibold hover:border-[var(--accent)] disabled:opacity-60"
									>
										{isSyncingPush ? "Syncing…" : "Refresh & Sync"}
									</button>
								</div>
							</>
						) : null}

						<div className="flex items-center justify-between gap-3 px-4 py-3.5">
							<div className="flex items-center gap-3 min-w-0">
								<div className="rounded-2xl bg-[var(--surface-2)] p-2.5 shrink-0 text-[var(--text-muted)]">
									<BellRing className="h-5 w-5" />
								</div>
								<div className="min-w-0">
									<p className="text-sm font-semibold">Test Notification</p>
									<p className="text-xs text-[var(--text-muted)]">
										Post a local test notification to verify channel sound and OS display.
									</p>
								</div>
							</div>
							<button
								type="button"
								onClick={() => void handleTestNotification()}
								className="shrink-0 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-1.5 text-xs font-semibold hover:border-[var(--accent)]"
							>
								Send Test
							</button>
						</div>
					</div>
				</div>
			</div>
		</section>
	);
}
