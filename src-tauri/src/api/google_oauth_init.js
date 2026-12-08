(config) => {
	"use strict";

	if (window.__freeGrindGoogleOauthInit) return;
	window.__freeGrindGoogleOauthInit = true;

	const CLIENT_ID = config.clientId;
	const HELPER_ORIGIN = "https://web.grindr.com";
	const GOOGLE_ORIGIN = "https://accounts.google.com";
	const GIS_SDK_URL = "https://accounts.google.com/gsi/client";
	const RESULT_URL = `${HELPER_ORIGIN}${config.resultPath}`;

	const reportToHost = (query) => {
		try {
			location.replace(`${RESULT_URL}?nonce=${encodeURIComponent(config.nonce)}&${query}`);
		} catch {}
	};
	const reportToken = (token) => reportToHost(`token=${encodeURIComponent(token)}`);
	const reportError = (message) => reportToHost(`error=${encodeURIComponent(String(message || "Google sign-in failed"))}`);

	// Google Identity Services blocks XHR/fetch that carry an X-Requested-With header
	// identifying an embedded WebView. Mask it across both transport primitives.
	const maskRequestedWithHeader = () => {
		const HEADER = "X-Requested-With";
		try {
			const open = XMLHttpRequest.prototype.open;
			XMLHttpRequest.prototype.open = function (...args) {
				const result = open.apply(this, args);
				try {
					this.setRequestHeader(HEADER, "");
				} catch {}
				return result;
			};
		} catch {}
		try {
			const nativeFetch = window.fetch;
			if (nativeFetch) {
				window.fetch = function (input, init) {
					try {
						const headers = new Headers();
						if (input && typeof input === "object" && input.headers) {
							input.headers.forEach((value, key) => headers.set(key, value));
						}
						if (init?.headers) {
							new Headers(init.headers).forEach((value, key) => headers.set(key, value));
						}
						headers.set(HEADER, "");
						init = { ...init, headers };
					} catch {}
					return nativeFetch.call(this, input, init);
				};
			}
		} catch {}
	};

	const matchAccessTokenInString = (text) => {
		const match = /access_token["'\s]*[=:]\s*["']?([^"'&\s\\)}\]]+)/i.exec(text);
		return match ? decodeURIComponent(match[1]) : null;
	};

	const extractAccessToken = (data) => {
		let found = null;
		const walk = (value, depth) => {
			if (found || value == null || depth > 6) return;
			if (typeof value === "string") {
				if (!value.includes("access_token")) return;
				found = matchAccessTokenInString(value);
				if (found) return;
				try {
					walk(JSON.parse(value), depth + 1);
				} catch {}
				return;
			}
			if (typeof value === "object") {
				if (typeof value.access_token === "string") {
					found = value.access_token;
					return;
				}
				for (const key of Object.keys(value)) {
					walk(value[key], depth + 1);
					if (found) return;
				}
			}
		};

		if (typeof data === "string") {
			const direct = matchAccessTokenInString(data);
			if (direct) return direct;
			try {
				walk(JSON.parse(data), 0);
			} catch {
				walk(data, 0);
			}
		} else {
			walk(data, 0);
		}
		return found;
	};

	// When window.open is polyfilled into top-level navigation inside a single WebView,
	// accounts.google.com tries to postMessage back to window.opener. Intercept both
	// window.opener.postMessage and message events before redirecting back to web.grindr.com.
	const captureTokenFromGoogleRelay = () => {
		let captured = false;
		const handle = (data) => {
			if (captured) return;
			const token = extractAccessToken(data);
			if (token) {
				captured = true;
				reportToken(token);
			}
		};

		const openerStub = {
			closed: false,
			focus: () => {},
			blur: () => {},
			close() {
				this.closed = true;
			},
			postMessage: (data) => handle(data),
		};

		try {
			window.opener = openerStub;
		} catch {}
		if (window.opener !== openerStub) {
			try {
				Object.defineProperty(window, "opener", {
					configurable: true,
					get: () => openerStub,
					set: () => {},
				});
			} catch {}
		}

		try {
			window.addEventListener(
				"message",
				(event) => {
					if (event.origin !== GOOGLE_ORIGIN) return;
					handle(event.data);
				},
				true,
			);
		} catch {}
	};

	let navigated = false;
	const navigateTop = (url) => {
		if (navigated || !url) return;
		url = String(url);
		if (!url || url === "about:blank") return;
		navigated = true;
		try {
			location.assign(url);
		} catch (error) {
			reportError(error?.message || error);
		}
	};

	const installPopupPolyfill = () => {
		window.open = (url) => {
			navigateTop(url);
			const fakeLocation = { assign: navigateTop, replace: navigateTop };
			try {
				Object.defineProperty(fakeLocation, "href", {
					get: () => "",
					set: navigateTop,
				});
			} catch {}
			return {
				closed: false,
				focus: () => {},
				blur: () => {},
				close: () => {},
				postMessage: () => {},
				get location() {
					return fakeLocation;
				},
				set location(value) {
					navigateTop(value);
				},
			};
		};
	};

	let sdkLoad = null;
	const loadGisSdk = () => {
		const existing = window.google?.accounts?.oauth2;
		if (existing) return Promise.resolve();
		if (!sdkLoad) {
			sdkLoad = (async () => {
				await new Promise((resolve, reject) => {
					const script = document.createElement("script");
					script.src = GIS_SDK_URL;
					script.async = true;
					script.onload = resolve;
					script.onerror = () => reject(new Error("Google sign-in script failed to load"));
					(document.head || document.documentElement).appendChild(script);
				});
				for (let attempt = 0; attempt < 100; attempt++) {
					if (window.google?.accounts?.oauth2) return;
					await new Promise((resolve) => setTimeout(resolve, 50));
				}
				throw new Error("Google sign-in SDK did not initialize");
			})().catch((error) => {
				sdkLoad = null;
				throw error;
			});
		}
		return sdkLoad;
	};

	const requestAccessTokenViaGis = async () => {
		await loadGisSdk();
		return new Promise((resolve, reject) => {
			let settled = false;
			const resolveOnce = (token) => {
				if (settled) return;
				settled = true;
				resolve(token);
			};
			const rejectOnce = (error) => {
				if (settled) return;
				settled = true;
				reject(error);
			};
			const tokenClient = window.google.accounts.oauth2.initTokenClient({
				client_id: CLIENT_ID,
				scope: "email profile",
				callback: (response) => {
					const token = response?.access_token;
					if (token) resolveOnce(token);
					else rejectOnce(new Error("Google returned no access token"));
				},
				error_callback: (error) => {
					rejectOnce(new Error(error?.message || error?.type || "Google sign-in failed"));
				},
			});
			tokenClient.requestAccessToken({ prompt: "select_account" });
		});
	};

	const startGoogleSignIn = () => {
		if (location.pathname === config.resultPath) return;
		try {
			window.stop();
		} catch {}
		installPopupPolyfill();

		try {
			document.documentElement.innerHTML =
				'<head><meta charset="utf-8" />' +
				'<meta name="viewport" content="width=device-width,initial-scale=1" />' +
				"<title>Continue with Google</title>" +
				"<style>" +
				"*{box-sizing:border-box}" +
				"html,body{margin:0;padding:0;min-height:100vh;background:#0f1115;color:#f4f4f5;" +
				"font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;" +
				"display:flex;align-items:center;justify-content:center;padding:24px}" +
				".fg-card{width:100%;max-width:360px;background:#181b22;border:1px solid #2b303c;" +
				"border-radius:18px;padding:28px 24px;text-align:center;box-shadow:0 18px 48px rgba(0,0,0,.45)}" +
				".fg-title{margin:0 0 8px;font-size:18px;font-weight:700;color:#fff}" +
				".fg-sub{margin:0 0 22px;font-size:13px;line-height:1.5;color:#a1a7b5}" +
				".fg-btn{width:100%;height:44px;border:none;border-radius:12px;background:#fff;color:#111827;" +
				"font-size:14px;font-weight:600;cursor:pointer;display:flex;align-items:center;" +
				"justify-content:center;gap:10px;transition:opacity .15s}" +
				".fg-btn:hover:not(:disabled){opacity:.92}" +
				".fg-btn:disabled{opacity:.6;cursor:wait}" +
				".fg-status{margin:14px 0 0;min-height:18px;font-size:12px;color:#a1a7b5}" +
				".fg-status.err{color:#f87171}" +
				"</style></head>" +
				'<body><div class="fg-card">' +
				'<h1 class="fg-title">Sign in with Google</h1>' +
				'<p class="fg-sub">Authenticate your Google account for Grindr. Once complete, you will return to Free Grind automatically.</p>' +
				'<button id="fg-google-start" class="fg-btn" type="button">' +
				'<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">' +
				'<path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"/>' +
				'<path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"/>' +
				'<path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"/>' +
				'<path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.51C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"/>' +
				"</svg>" +
				"<span>Continue with Google</span></button>" +
				'<p id="fg-google-status" class="fg-status"></p>' +
				"</div></body>";
		} catch {}

		const btn = document.getElementById("fg-google-start");
		const status = document.getElementById("fg-google-status");
		if (!btn) return;

		btn.addEventListener("click", async () => {
			btn.disabled = true;
			if (status) {
				status.className = "fg-status";
				status.textContent = "Opening Google Sign-In…";
			}
			try {
				const token = await requestAccessTokenViaGis();
				reportToken(token);
			} catch (error) {
				btn.disabled = false;
				if (status) {
					status.className = "fg-status err";
					status.textContent = String(error?.message || error || "Failed to start Google Sign-In");
				}
			}
		});
	};

	maskRequestedWithHeader();
	if (location.origin === GOOGLE_ORIGIN) {
		captureTokenFromGoogleRelay();
	} else if (location.origin === HELPER_ORIGIN) {
		if (document.documentElement) {
			startGoogleSignIn();
		} else {
			const observer = new MutationObserver(() => {
				if (!document.documentElement) return;
				observer.disconnect();
				startGoogleSignIn();
			});
			observer.observe(document, { childList: true });
		}
	}
}
