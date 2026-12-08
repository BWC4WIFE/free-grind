import { useState, type InputHTMLAttributes, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { isTauri } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { platform } from "@tauri-apps/plugin-os";
import { useAuth } from "../../contexts/useAuth";
import { AuthShell } from "../../components/ui/auth-shell";
import { BottomSheet } from "../../components/ui/bottom-sheet";
import { Button } from "../../components/ui/button";
import { BugReportButton } from "../../components/ui/BugReportButton";
import type { SignInMethod } from "../../types/auth";
import { useTranslation } from "react-i18next";
import { Mail, Lock, KeyRound, AlertCircle, HelpCircle, ChevronDown, ChevronUp, ClipboardPaste, Eye, EyeOff, ExternalLink, X } from "lucide-react";
import { cn } from "../../utils/cn";

const OPEN_GRIND_GOOGLE_OAUTH_APK_URL =
	"https://github.com/VityaSchel/open-grind-google-oauth-android-app/releases";
const FIREFOX_GOOGLE_OAUTH_EXT_URL =
	"https://addons.mozilla.org/en-US/firefox/addon/grindr-google-oauth/";

function isAndroidRuntime(): boolean {
	if (
		typeof (window as Window & { FreeGrindBridge?: unknown }).FreeGrindBridge !== "undefined"
	) {
		return true;
	}
	if (!isTauri()) {
		return false;
	}
	try {
		return platform() === "android";
	} catch {
		return false;
	}
}

function openExternalHelper(url: string): void {
	openUrl(url).catch(() => {
		window.open(url, "_blank", "noopener,noreferrer");
	});
}

function looksLikeGoogleTokenInput(raw: string): boolean {
	const clean = raw.trim().replace(/^['"]|['"]$/g, "");
	return (
		clean.startsWith("ya29.") ||
		/ya29\.[A-Za-z0-9._-]+/.test(clean) ||
		/^fg(?:bundle)?1:/i.test(clean)
	);
}

function AuthMethodTab({
	active,
	icon,
	label,
	onClick,
}: {
	active: boolean;
	icon: ReactNode;
	label: string;
	onClick: () => void;
}) {
	return (
		<button
			type="button"
			onClick={onClick}
			className={cn(
				"flex flex-1 items-center justify-center gap-1.5 rounded-[10px] py-2 text-sm font-medium transition-all duration-200 active:scale-[0.97]",
				active
					? "bg-[var(--accent)] text-[var(--accent-contrast)] shadow-md shadow-[var(--accent)]/25"
					: "text-[var(--text-muted)] hover:text-[var(--text)]",
			)}
		>
			{icon}
			{label}
		</button>
	);
}

function IconInput({
	icon,
	className,
	rightSlot,
	...inputProps
}: { icon: ReactNode; rightSlot?: ReactNode } & InputHTMLAttributes<HTMLInputElement>) {
	return (
		<div className="group relative">
			<span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] transition-colors duration-150 group-focus-within:text-[var(--accent)]">
				{icon}
			</span>
			<input {...inputProps} className={cn("input-field pl-9", rightSlot && "pr-10", className)} />
			{rightSlot ? (
				<span className="absolute right-3 top-1/2 -translate-y-1/2">{rightSlot}</span>
			) : null}
		</div>
	);
}

function AuthSubmitSection({
	error,
	loading,
	disabled,
	loadingLabel,
	label,
}: {
	error: string | null;
	loading: boolean;
	disabled: boolean;
	loadingLabel: string;
	label: string;
}) {
	return (
		<>
			{error ? (
				<div className="flex items-center gap-2 rounded-xl border border-[color-mix(in_srgb,var(--border)_60%,#f87171_40%)] bg-[color-mix(in_srgb,var(--surface)_88%,#f87171_12%)] px-3 py-2.5 text-sm text-[var(--text)]">
					<AlertCircle className="h-4 w-4 shrink-0 text-[#f87171]" />
					<span>{error}</span>
				</div>
			) : null}
			<div className="pt-1">
				<Button
					type="submit"
					variant="primary"
					loading={loading}
					disabled={disabled}
					className="w-full"
				>
					{loading ? loadingLabel : label}
				</Button>
			</div>
		</>
	);
}

export function SignInPage() {
	const { t } = useTranslation();
	const [searchParams] = useSearchParams();
	const addProfileMode = searchParams.get("mode") === "add-profile";
	const [method, setMethod] = useState<SignInMethod>("password");

	const [email, setEmail] = useState("");
	const [password, setPassword] = useState("");
	const [showPassword, setShowPassword] = useState(false);
	const [isPasswordLoading, setIsPasswordLoading] = useState(false);

	const [jwtToken, setJwtToken] = useState("");
	const [showTokenGuide, setShowTokenGuide] = useState(false);
	const [isTokenLoading, setIsTokenLoading] = useState(false);
	const [isFacebookLoading, setIsFacebookLoading] = useState(false);
	const [isGoogleLoading, setIsGoogleLoading] = useState(false);
	const [showAndroidGoogleSheet, setShowAndroidGoogleSheet] = useState(false);
	const [googleTokenInput, setGoogleTokenInput] = useState("");
	const [googleSheetError, setGoogleSheetError] = useState<string | null>(null);

	const {
		login,
		loginWithJwt,
		loginWithFacebook,
		loginWithGoogle,
		loginWithGoogleToken,
		error,
	} = useAuth();
	const navigate = useNavigate();
	const isAndroid = isAndroidRuntime();

	const isPasswordFormValid = email.trim().length > 0 && password.trim().length > 0;
	const isTokenFormValid = jwtToken.trim().length > 0;

	const handlePasswordSubmit = async (e: React.FormEvent) => {
		e.preventDefault();
		setIsPasswordLoading(true);
		try {
			await login(email, password);
			navigate("/");
		} catch {
			// AuthContext updates `error`, which is rendered in the form.
		} finally {
			setIsPasswordLoading(false);
		}
	};

	const handleTokenSubmit = async (e: React.FormEvent) => {
		e.preventDefault();
		setIsTokenLoading(true);
		try {
			await loginWithJwt(jwtToken.trim());
			navigate("/");
		} catch {
			// AuthContext updates `error`, which is rendered in the form.
		} finally {
			setIsTokenLoading(false);
		}
	};

	const handlePasteToken = async () => {
		try {
			const clip = await navigator.clipboard?.readText();
			if (clip?.trim()) {
				setJwtToken(clip.trim());
			}
		} catch {
			// Ignore clipboard permission errors in restricted webviews.
		}
	};

	const handleFacebookLogin = async () => {
		setIsFacebookLoading(true);
		try {
			await loginWithFacebook();
			navigate("/");
		} catch {
			// AuthContext updates `error`, which is rendered in the form.
		} finally {
			setIsFacebookLoading(false);
		}
	};

	const handleGoogleLogin = async () => {
		if (isAndroid) {
			setGoogleSheetError(null);
			setShowAndroidGoogleSheet(true);
			return;
		}
		setIsGoogleLoading(true);
		try {
			await loginWithGoogle();
			navigate("/");
		} catch {
			// AuthContext updates `error`, which is rendered in the form.
		} finally {
			setIsGoogleLoading(false);
		}
	};

	const submitGoogleTokenValue = async (rawToken: string) => {
		const trimmed = rawToken.trim();
		if (!trimmed) {
			setGoogleSheetError(
				t("auth.sign_in.google_android_empty", {
					defaultValue: "Paste your Google token (ya29...) first.",
				}),
			);
			return;
		}
		if (!looksLikeGoogleTokenInput(trimmed)) {
			setGoogleSheetError(
				t("auth.sign_in.google_android_invalid_hint", {
					defaultValue:
						"That doesn't look like a Google OAuth token (usually starts with ya29.) or an exported fg1: session token.",
				}),
			);
			return;
		}
		setGoogleSheetError(null);
		setIsGoogleLoading(true);
		try {
			if (/^fg(?:bundle)?1:/i.test(trimmed)) {
				await loginWithJwt(trimmed);
			} else {
				await loginWithGoogleToken(trimmed);
			}
			setShowAndroidGoogleSheet(false);
			navigate("/");
		} catch {
			// AuthContext displays the toast/error; keep sheet open so the user can retry.
		} finally {
			setIsGoogleLoading(false);
		}
	};

	const handlePasteGoogleToken = async (autoSubmit = false) => {
		try {
			const clip = await navigator.clipboard?.readText();
			const value = clip?.trim() ?? "";
			if (!value) {
				setGoogleSheetError(
					t("auth.sign_in.google_android_clipboard_empty", {
						defaultValue: "Clipboard is empty. Copy the token from the Google helper first.",
					}),
				);
				return;
			}
			setGoogleTokenInput(value);
			setGoogleSheetError(null);
			if (autoSubmit) {
				await submitGoogleTokenValue(value);
			}
		} catch {
			setGoogleSheetError(
				t("auth.sign_in.google_android_clipboard_blocked", {
					defaultValue: "Could not read clipboard automatically. Long-press the box below to paste.",
				}),
			);
		}
	};

	return (
		<AuthShell
			title={addProfileMode ? t("auth.sign_in.add_profile_title", { defaultValue: "Add Profile" }) : t("auth.sign_in.title")}
			subtitle={addProfileMode ? t("auth.sign_in.add_profile_subtitle", { defaultValue: "Sign in with the account you want to add." }) : t("auth.sign_in.subtitle")}
			footer={
				addProfileMode ? (
					<div className="flex flex-col items-center gap-3">
						<button
							type="button"
							onClick={() => navigate(-1)}
							className="text-sm text-[var(--text-muted)] hover:text-[var(--text)]"
						>
							{t("common.cancel", { defaultValue: "Cancel" })}
						</button>
					</div>
				) : (
					<div className="flex flex-col items-center gap-3">
						<span className="text-sm text-[var(--text-muted)]">
							{t("auth.sign_in.no_account_label")}{" "}
							<Link
								to="/auth/sign-up"
								className="font-bold underline hover:text-[var(--text)]"
							>
								{t("auth.sign_in.no_account_action")}
							</Link>
						</span>
						<BugReportButton />
					</div>
				)
			}
		>
			{/* Third-party OAuth */}
			<div className="mb-4 space-y-2">
				<Button
					type="button"
					variant="secondary"
					loading={isGoogleLoading}
					disabled={isPasswordLoading || isTokenLoading || isFacebookLoading || isGoogleLoading}
					onClick={() => void handleGoogleLogin()}
					className="flex w-full items-center justify-center gap-2 border-[var(--border)] bg-white text-[#1f1f1f] hover:bg-[#f3f4f6]"
				>
					<svg
						className="h-4 w-4 shrink-0"
						viewBox="0 0 24 24"
						aria-hidden="true"
					>
						<path
							fill="#4285F4"
							d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
						/>
						<path
							fill="#34A853"
							d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
						/>
						<path
							fill="#FBBC05"
							d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
						/>
						<path
							fill="#EA4335"
							d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
						/>
					</svg>
					<span>
						{t("auth.sign_in.continue_with_google", {
							defaultValue: "Continue with Google",
						})}
					</span>
				</Button>
				<Button
					type="button"
					variant="secondary"
					loading={isFacebookLoading}
					disabled={isPasswordLoading || isTokenLoading || isFacebookLoading || isGoogleLoading}
					onClick={() => void handleFacebookLogin()}
					className="flex w-full items-center justify-center gap-2 border-transparent bg-[#1877F2] text-white hover:bg-[#166fe5]"
				>
					<svg
						className="h-4 w-4 shrink-0 fill-current"
						viewBox="0 0 24 24"
						aria-hidden="true"
					>
						<path d="M22.675 0h-21.35c-.732 0-1.325.593-1.325 1.325v21.351c0 .731.593 1.324 1.325 1.324h11.495v-9.294h-3.128v-3.622h3.128v-2.671c0-3.1 1.893-4.788 4.659-4.788 1.325 0 2.463.099 2.795.143v3.24l-1.918.001c-1.504 0-1.795.715-1.795 1.763v2.313h3.587l-.467 3.622h-3.12v9.293h6.116c.73 0 1.323-.593 1.323-1.325v-21.35c0-.732-.593-1.325-1.325-1.325z" />
					</svg>
					<span>
						{t("auth.sign_in.continue_with_facebook", {
							defaultValue: "Continue with Facebook",
						})}
					</span>
				</Button>
			</div>

			{/* Method selector */}
			<div className="mb-6 flex gap-1 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-2)] p-1 shadow-sm">
				<AuthMethodTab
					active={method === "password"}
					icon={<Lock className="h-3.5 w-3.5" />}
					label={t("auth.sign_in.method_password")}
					onClick={() => setMethod("password")}
				/>
				<AuthMethodTab
					active={method === "token"}
					icon={<KeyRound className="h-3.5 w-3.5" />}
					label={t("auth.sign_in.method_token")}
					onClick={() => setMethod("token")}
				/>
			</div>

			{method === "password" ? (
				<form key="password" onSubmit={handlePasswordSubmit} className="animate-fade-in space-y-3">
					<IconInput
						icon={<Mail className="h-4 w-4" />}
						type="email"
						value={email}
						onChange={(e) => setEmail(e.target.value)}
						required
						autoFocus
						placeholder={t("auth.common.email")}
					/>
					<IconInput
						icon={<Lock className="h-4 w-4" />}
						type={showPassword ? "text" : "password"}
						value={password}
						onChange={(e) => setPassword(e.target.value)}
						required
						placeholder={t("auth.common.password")}
						rightSlot={
							<button
								type="button"
								onClick={() => setShowPassword((prev) => !prev)}
								className="flex items-center p-0 text-[var(--text-muted)] hover:text-[var(--text)]"
								tabIndex={-1}
								aria-label={
									showPassword
										? t("auth.common.hide_password")
										: t("auth.common.show_password")
								}
							>
								{showPassword ? (
									<EyeOff className="h-4 w-4" />
								) : (
									<Eye className="h-4 w-4" />
								)}
							</button>
						}
					/>
					<AuthSubmitSection
						error={error}
						loading={isPasswordLoading}
						disabled={!isPasswordFormValid}
						loadingLabel={t("auth.sign_in.signing_in")}
						label={t("auth.sign_in.submit")}
					/>
				</form>
			) : (
				<form key="token" onSubmit={handleTokenSubmit} className="animate-fade-in space-y-3">
					<div>
						<button
							type="button"
							onClick={() => setShowTokenGuide((v) => !v)}
							aria-expanded={showTokenGuide}
							className="mb-2 flex items-center gap-1.5 text-xs font-medium leading-relaxed text-[var(--accent)] hover:underline"
						>
							<HelpCircle className="h-3.5 w-3.5 shrink-0" />
							<span>{t("auth.sign_in.token_help", { defaultValue: "How to get your login token" })}</span>
							{showTokenGuide ? (
								<ChevronUp className="h-3.5 w-3.5 shrink-0" />
							) : (
								<ChevronDown className="h-3.5 w-3.5 shrink-0" />
							)}
						</button>
						{showTokenGuide ? (
							<div className="mb-3 space-y-2 rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/70 p-3 text-xs leading-relaxed text-[var(--text-muted)]">
								<p className="font-semibold text-[var(--text)]">
									{t("auth.sign_in.token_guide_title", { defaultValue: "Works on Windows, Android & iOS:" })}
								</p>
								<ol className="list-decimal space-y-1.5 pl-4">
									<li>
										<span className="font-medium text-[var(--text)]">
											{t("auth.sign_in.token_guide_device_label", { defaultValue: "From another FreeGrind device:" })}
										</span>{" "}
										{t("auth.sign_in.token_guide_device", {
											defaultValue: "Open the profile Account Switcher or Settings → Profile → Copy Login Token (fg1:... for one account, fgbundle1:... for multiple accounts).",
										})}
									</li>
									<li>
										<span className="font-medium text-[var(--text)]">
											{t("auth.sign_in.token_guide_web_label", { defaultValue: "From web.grindr.com (desktop browser):" })}
										</span>{" "}
										{t("auth.sign_in.token_guide_web", {
											defaultValue: "Sign in, open DevTools (F12) → Network tab, select any v3/v4/v8 request (e.g. sessions), and copy the Authorization header (Grindr3 eyJ...) or raw session JSON.",
										})}
									</li>
									<li>
										<span className="font-medium text-[var(--text)]">
											{t("auth.sign_in.token_guide_tp_label", { defaultValue: "Google, Facebook, or Apple account:" })}
										</span>{" "}
										{t("auth.sign_in.token_guide_tp", {
											defaultValue: "Paste a Google access token (ya29...) from Continue with Google's Android helper / webextension, or a Facebook token (EAA...) / redirect URL. For Apple Sign-In accounts, sideloaded apps cannot run native Apple auth — use Forgot Password on web.grindr.com with your Apple ID or @privaterelay.appleid.com email to set a password or extract a session token.",
										})}
									</li>
								</ol>
							</div>
						) : null}
						<IconInput
							icon={<KeyRound className="h-4 w-4" />}
							type="text"
							value={jwtToken}
							onChange={(e) => setJwtToken(e.target.value)}
							required
							autoFocus
							placeholder="fg1:... / fgbundle1:... / eyJhbGciOi..."
							autoComplete="off"
							rightSlot={
								<button
									type="button"
									onClick={() => void handlePasteToken()}
									aria-label={t("auth.sign_in.paste_token", { defaultValue: "Paste token from clipboard" })}
									title={t("auth.sign_in.paste_token", { defaultValue: "Paste token from clipboard" })}
									className="text-[var(--text-muted)] transition-colors hover:text-[var(--text)]"
								>
									<ClipboardPaste className="h-4 w-4" />
								</button>
							}
						/>
					</div>
					<AuthSubmitSection
						error={error}
						loading={isTokenLoading}
						disabled={!isTokenFormValid}
						loadingLabel={t("auth.sign_in.signing_in")}
						label={t("auth.sign_in.submit")}
					/>
				</form>
			)}
			{showAndroidGoogleSheet ? (
				<BottomSheet
					onClose={() => {
						if (!isGoogleLoading) setShowAndroidGoogleSheet(false);
					}}
					isProcessing={isGoogleLoading}
					panelClassName="max-h-[88dvh]"
				>
					<div className="space-y-4 overflow-y-auto px-4 pb-2 pt-1">
						<div className="flex items-start justify-between gap-3">
							<div>
								<h2 className="text-base font-bold text-[var(--text)]">
									{t("auth.sign_in.google_android_title", {
										defaultValue: "Sign in with Google on Android",
									})}
								</h2>
								<p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
									{t("auth.sign_in.google_android_subtitle", {
										defaultValue:
											"Google blocks embedded Android WebView sign-ins. Sign in once using one of these helpers, copy the token, and paste it below — Free Grind will stay signed in automatically afterward.",
									})}
								</p>
							</div>
							<button
								type="button"
								disabled={isGoogleLoading}
								onClick={() => setShowAndroidGoogleSheet(false)}
								aria-label={t("common.close", { defaultValue: "Close" })}
								className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
							>
								<X className="h-4 w-4" />
							</button>
						</div>

						<div className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/65 p-3 text-xs">
							<p className="font-semibold text-[var(--text)]">
								{t("auth.sign_in.google_android_step1_title", {
									defaultValue: "Step 1: Get your Google token (ya29...)",
								})}
							</p>
							<div className="grid gap-2">
								<button
									type="button"
									onClick={() => openExternalHelper(OPEN_GRIND_GOOGLE_OAUTH_APK_URL)}
									className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-left transition hover:border-[var(--accent)]"
								>
									<div>
										<div className="font-semibold text-[var(--text)]">
											{t("auth.sign_in.google_android_helper_apk", {
												defaultValue: "Open Grind Google OAuth App (Recommended)",
											})}
										</div>
										<div className="text-[11px] text-[var(--text-muted)]">
											{t("auth.sign_in.google_android_helper_apk_desc", {
												defaultValue: "Install the tiny helper APK, sign in, and tap Copy token.",
											})}
										</div>
									</div>
									<ExternalLink className="h-4 w-4 shrink-0 text-[var(--accent)]" />
								</button>
								<button
									type="button"
									onClick={() => openExternalHelper(FIREFOX_GOOGLE_OAUTH_EXT_URL)}
									className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-left transition hover:border-[var(--accent)]"
								>
									<div>
										<div className="font-semibold text-[var(--text)]">
											{t("auth.sign_in.google_android_firefox_ext", {
												defaultValue: "Firefox for Android Extension",
											})}
										</div>
										<div className="text-[11px] text-[var(--text-muted)]">
											{t("auth.sign_in.google_android_firefox_ext_desc", {
												defaultValue: "Add the extension in Firefox, open web.grindr.com, and copy token.",
											})}
										</div>
									</div>
									<ExternalLink className="h-4 w-4 shrink-0 text-[var(--accent)]" />
								</button>
							</div>
							<p className="text-[11px] text-[var(--text-muted)]">
								{t("auth.sign_in.google_android_desktop_tip", {
									defaultValue:
										"Tip: If you already signed in on Windows/Mac/iOS Free Grind, you can copy an exported fg1: token and paste it here too.",
								})}
							</p>
						</div>

						<form
							onSubmit={(e) => {
								e.preventDefault();
								void submitGoogleTokenValue(googleTokenInput);
							}}
							className="space-y-3"
						>
							<div className="space-y-1.5">
								<label
									htmlFor="fg-android-google-token"
									className="block text-xs font-semibold text-[var(--text)]"
								>
									{t("auth.sign_in.google_android_step2_title", {
										defaultValue: "Step 2: Paste token and sign in",
									})}
								</label>
								<IconInput
									id="fg-android-google-token"
									icon={<KeyRound className="h-4 w-4" />}
									type="text"
									value={googleTokenInput}
									onChange={(e) => {
										setGoogleTokenInput(e.target.value);
										if (googleSheetError) setGoogleSheetError(null);
									}}
									placeholder="ya29.... or fg1:..."
									autoComplete="off"
									rightSlot={
										<button
											type="button"
											onClick={() => void handlePasteGoogleToken(false)}
											aria-label={t("auth.sign_in.paste_token", { defaultValue: "Paste token from clipboard" })}
											title={t("auth.sign_in.paste_token", { defaultValue: "Paste token from clipboard" })}
											className="text-[var(--text-muted)] transition-colors hover:text-[var(--text)]"
										>
											<ClipboardPaste className="h-4 w-4" />
										</button>
									}
								/>
							</div>

							{(googleSheetError || error) ? (
								<div className="flex items-center gap-2 rounded-xl border border-[color-mix(in_srgb,var(--border)_60%,#f87171_40%)] bg-[color-mix(in_srgb,var(--surface)_88%,#f87171_12%)] px-3 py-2 text-xs text-[var(--text)]">
									<AlertCircle className="h-4 w-4 shrink-0 text-[#f87171]" />
									<span>{googleSheetError || error}</span>
								</div>
							) : null}

							<div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
								<Button
									type="button"
									variant="secondary"
									disabled={isGoogleLoading}
									onClick={() => void handlePasteGoogleToken(true)}
									className="w-full"
								>
									<ClipboardPaste className="mr-1.5 h-4 w-4" />
									{t("auth.sign_in.google_android_paste_and_signin", {
										defaultValue: "Paste & Sign In",
									})}
								</Button>
								<Button
									type="submit"
									variant="primary"
									loading={isGoogleLoading}
									disabled={!googleTokenInput.trim() || isGoogleLoading}
									className="w-full"
								>
									{isGoogleLoading
										? t("auth.sign_in.signing_in")
										: t("auth.sign_in.submit")}
								</Button>
							</div>
						</form>
					</div>
				</BottomSheet>
			) : null}
		</AuthShell>
	);
}
