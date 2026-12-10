import { isPermissionGranted, requestPermission } from "@tauri-apps/plugin-notification";
import { isTauriRuntime } from "../services/tauriWebSocket";
import { notifyLocal } from "../services/localNotify";

// Shared by NotificationsPage (the settings toggles) and ChatRealtimeBridge
// (which gates the instant foreground notifications it fires from the chat
// WebSocket) — lets the user control chat and tap notifications separately,
// plus one general switch for whether either shows while the app is open
// (foreground) or only via FCM once it's backgrounded/closed.
export const CHAT_NOTIFICATIONS_ENABLED_KEY = "notif_chat_enabled";
export const TAP_NOTIFICATIONS_ENABLED_KEY = "notif_taps_enabled";
export const FOREGROUND_NOTIFICATIONS_ENABLED_KEY = "notif_foreground_enabled";

type AndroidNotifBridge = {
	setNotificationPreferences?: (json: string) => void;
	checkNotificationPermission?: () => boolean;
	requestNotificationPermission?: () => boolean;
	openNotificationSettings?: () => void;
	isIgnoringBatteryOptimizations?: () => boolean;
	requestIgnoreBatteryOptimizations?: () => boolean;
	refreshFcmToken?: () => void;
	sendTestNotification?: () => boolean;
};

function getAndroidNotifBridge(): AndroidNotifBridge | undefined {
	if (typeof window === "undefined") {
		return undefined;
	}
	return (window as unknown as { FreeGrindBridge?: AndroidNotifBridge }).FreeGrindBridge;
}

export function isAndroidNotifBridgePresent(): boolean {
	return getAndroidNotifBridge() != null;
}

// All three default to enabled (true) — absence of a stored value, or any
// value other than the literal "false", means "on", so existing installs
// that never touched these keys keep today's always-on behavior.
function readSetting(key: string): boolean {
	return typeof window === "undefined" || localStorage.getItem(key) !== "false";
}

export function isChatNotificationsEnabled(): boolean {
	return readSetting(CHAT_NOTIFICATIONS_ENABLED_KEY);
}
export function isTapNotificationsEnabled(): boolean {
	return readSetting(TAP_NOTIFICATIONS_ENABLED_KEY);
}
export function isForegroundNotificationsEnabled(): boolean {
	return readSetting(FOREGROUND_NOTIFICATIONS_ENABLED_KEY);
}

// Android's FCM push is posted natively (FreeGrindFirebaseMessagingService /
// NotificationPoster), entirely outside this WebView's JS — so these
// preferences need mirroring into MainActivity for the background/foreground
// FCM path to honor them too, not just the instant WS-triggered path here.
// No-op outside the Android WebView.
export function syncNotificationSettingsToNative(): void {
	try {
		const payload = JSON.stringify({
			chatEnabled: isChatNotificationsEnabled(),
			tapsEnabled: isTapNotificationsEnabled(),
			foregroundEnabled: isForegroundNotificationsEnabled(),
		});
		getAndroidNotifBridge()?.setNotificationPreferences?.(payload);
	} catch {
		// no-op outside the Android WebView
	}
}

export async function checkSystemNotificationPermission(): Promise<boolean> {
	const bridge = getAndroidNotifBridge();
	if (bridge?.checkNotificationPermission) {
		try {
			return bridge.checkNotificationPermission();
		} catch {
			return false;
		}
	}
	if (!isTauriRuntime()) {
		return typeof Notification !== "undefined" && Notification.permission === "granted";
	}
	try {
		return await isPermissionGranted();
	} catch {
		return false;
	}
}

export async function requestSystemNotificationPermission(): Promise<boolean> {
	const bridge = getAndroidNotifBridge();
	if (bridge?.checkNotificationPermission) {
		if (bridge.checkNotificationPermission()) {
			return true;
		}
		bridge.requestNotificationPermission?.();
		for (let i = 0; i < 20; i += 1) {
			await new Promise((resolve) => setTimeout(resolve, 400));
			if (bridge.checkNotificationPermission()) {
				return true;
			}
		}
		return bridge.checkNotificationPermission();
	}
	if (!isTauriRuntime()) {
		if (typeof Notification === "undefined") return false;
		return (await Notification.requestPermission()) === "granted";
	}
	try {
		const res = await requestPermission();
		return res === "granted";
	} catch {
		return false;
	}
}

export function openSystemNotificationSettings(): void {
	getAndroidNotifBridge()?.openNotificationSettings?.();
}

export function isAndroidBatteryOptimizationIgnored(): boolean | null {
	const bridge = getAndroidNotifBridge();
	if (!bridge?.isIgnoringBatteryOptimizations) {
		return null;
	}
	try {
		return bridge.isIgnoringBatteryOptimizations();
	} catch {
		return null;
	}
}

export function requestAndroidBatteryOptimizationExemption(): boolean {
	return getAndroidNotifBridge()?.requestIgnoreBatteryOptimizations?.() ?? false;
}

export function refreshAndroidFcmToken(): void {
	getAndroidNotifBridge()?.refreshFcmToken?.();
}

export async function sendTestSystemNotification(): Promise<boolean> {
	const bridge = getAndroidNotifBridge();
	if (bridge?.sendTestNotification) {
		try {
			return bridge.sendTestNotification();
		} catch {
			return false;
		}
	}
	await notifyLocal({
		title: "Notifications Working",
		body: "Local notification delivery is enabled on this device.",
		group: "test",
		suppress: false,
	});
	return true;
}
