import { Component, type CSSProperties, type ErrorInfo, type ReactNode } from "react";
import {
	copyCrashDiagnostics,
	reportCrashOnGitHub,
	saveCrashDiagnostics,
	showCrashOverlay,
} from "../utils/crashOverlay";

type CrashBoundaryProps = {
	children: ReactNode;
};

type CrashBoundaryState = {
	hasError: boolean;
	message: string;
	detail?: string;
	statusMessage?: string;
};

const ACTION_BTN_STYLE: CSSProperties = {
	padding: "8px 12px",
	font: "inherit",
	color: "#fff",
	background: "rgba(255,255,255,0.15)",
	border: "1px solid rgba(255,255,255,0.35)",
	borderRadius: "8px",
	cursor: "pointer",
};

/**
 * Catches React render errors that would otherwise destroy the whole tree
 * (showing as a black screen) and displays them on screen instead, tbh this is kinda dumb but idk i was bored
 */
export class CrashBoundary extends Component<CrashBoundaryProps, CrashBoundaryState> {
	state: CrashBoundaryState = { hasError: false, message: "" };

	static getDerivedStateFromError(error: Error): CrashBoundaryState {
		return {
			hasError: true,
			message: error.message,
			detail: error.stack,
		};
	}

	componentDidCatch(error: Error, info: ErrorInfo) {
		showCrashOverlay(`React render error: ${error.message}`, `${error.stack}\n\n${info.componentStack}`);
	}

	private buildCrashPayload() {
		return {
			id: "react-boundary",
			timestamp: new Date().toISOString(),
			title: `React render error: ${this.state.message}`,
			detail: this.state.detail,
		};
	}

	render() {
		if (this.state.hasError) {
			return (
				<div
					style={{
						position: "fixed",
						inset: 0,
						background: "#140000",
						color: "#fff",
						fontFamily: "monospace",
						fontSize: "12px",
						lineHeight: 1.4,
						padding: "calc(env(safe-area-inset-top, 0px) + 16px) 12px calc(env(safe-area-inset-bottom, 0px) + 16px) 12px",
						overflow: "auto",
						whiteSpace: "pre-wrap",
						wordBreak: "break-word",
						zIndex: 2147483647,
					}}
				>
					<div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 12 }}>
						<button
							type="button"
							style={ACTION_BTN_STYLE}
							onClick={() => {
								void copyCrashDiagnostics(this.buildCrashPayload()).then((statusMessage) =>
									this.setState({ statusMessage }),
								);
							}}
						>
							Copy Error & Logs
						</button>
						<button
							type="button"
							style={ACTION_BTN_STYLE}
							onClick={() => {
								void saveCrashDiagnostics(this.buildCrashPayload()).then((statusMessage) =>
									this.setState({ statusMessage }),
								);
							}}
						>
							Save Debug File
						</button>
						<button
							type="button"
							style={{
								...ACTION_BTN_STYLE,
								background: "rgba(255, 107, 107, 0.3)",
								border: "1px solid rgba(255, 107, 107, 0.65)",
							}}
							onClick={() => {
								void reportCrashOnGitHub(this.buildCrashPayload()).then((statusMessage) =>
									this.setState({ statusMessage }),
								);
							}}
						>
							Report on GitHub
						</button>
						<button
							type="button"
							style={ACTION_BTN_STYLE}
							onClick={() => window.location.reload()}
						>
							Reload App
						</button>
					</div>
					{this.state.statusMessage ? (
						<div
							style={{
								marginBottom: 12,
								padding: "8px 10px",
								borderRadius: 8,
								background: "rgba(255,255,255,0.1)",
								border: "1px solid rgba(255,255,255,0.22)",
							}}
						>
							{this.state.statusMessage}
						</div>
					) : null}
					<div style={{ fontWeight: "bold", color: "#ff6b6b" }}>
						React render error: {this.state.message}
					</div>
					{this.state.detail && (
						<div style={{ marginTop: 8, opacity: 0.85 }}>{this.state.detail}</div>
					)}
				</div>
			);
		}

		return this.props.children;
	}
}
