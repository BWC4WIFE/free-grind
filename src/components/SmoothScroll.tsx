import { useEffect, useRef, ReactNode } from "react";
import Lenis from "lenis";
import { useLocation } from "react-router-dom";
import { SMOOTH_SCROLL_CONFIG } from "../config/scroll-config";
import { isTouchOnlyDevice, startLenisIdleRaf } from "../utils/lenisRaf";

type SmoothScrollProps = {
	children: ReactNode;
	enabled?: boolean;
	smoothTouch?: boolean;
	duration?: number;
	wheelMultiplier?: number;
	touchMultiplier?: number;
	lerp?: number;
};

/**
 * SmoothScroll component using Lenis.
 */
export function SmoothScroll({
	children,
	enabled = SMOOTH_SCROLL_CONFIG.enabled,
	smoothTouch = SMOOTH_SCROLL_CONFIG.smoothTouch,
	duration = SMOOTH_SCROLL_CONFIG.duration,
	wheelMultiplier = SMOOTH_SCROLL_CONFIG.wheelMultiplier,
	touchMultiplier = SMOOTH_SCROLL_CONFIG.touchMultiplier,
	lerp = SMOOTH_SCROLL_CONFIG.lerp,
}: SmoothScrollProps) {
	const lenisRef = useRef<Lenis | null>(null);
	const location = useLocation();
	const shouldEnableLenis = enabled && (smoothTouch || !isTouchOnlyDevice());

	useEffect(() => {
		if (!shouldEnableLenis) {
			if (lenisRef.current) {
				lenisRef.current.destroy();
				lenisRef.current = null;
				delete (window as any).lenis;
				document.documentElement.classList.remove("lenis", "lenis-smooth", "lenis-scrolling");
			}
			return;
		}

		// Initialize Lenis
		const lenis = new Lenis({
			duration: duration,
			lerp: lerp,
			easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
			orientation: "vertical",
			gestureOrientation: "vertical",
			smoothWheel: true,
			wheelMultiplier: wheelMultiplier,
			touchMultiplier: touchMultiplier,
			autoResize: true,
		});

		lenisRef.current = lenis;
		(window as any).lenis = lenis;

		// Add Lenis classes to HTML element
		document.documentElement.classList.add("lenis");
		document.documentElement.classList.add("lenis-smooth");

		const stopRaf = startLenisIdleRaf(lenis, window);

		// Ensure initial size is correct
		const resizeTimer = setTimeout(() => {
			lenis.resize();
		}, 100);

		return () => {
			clearTimeout(resizeTimer);
			stopRaf();
			lenis.destroy();
			if (lenisRef.current === lenis) {
				lenisRef.current = null;
			}
			delete (window as any).lenis;
			document.documentElement.classList.remove("lenis", "lenis-smooth", "lenis-scrolling");
		};
	}, [shouldEnableLenis, duration, wheelMultiplier, touchMultiplier, lerp]);

	// Global scroll-to-top on route change
	useEffect(() => {
		if (!enabled) return;
		const pagesWithoutTopReset = ["/", "/chat"];
		if (lenisRef.current) {
			if (!pagesWithoutTopReset.includes(location.pathname)) {
				lenisRef.current.scrollTo(0, { immediate: true });
			}

			// Small delay to ensure DOM is rendered before resizing
			const timer = setTimeout(() => {
				lenisRef.current?.resize();
			}, 150);
			return () => clearTimeout(timer);
		}
		if (!pagesWithoutTopReset.includes(location.pathname)) {
			window.scrollTo(0, 0);
		}
	}, [location.pathname, enabled, shouldEnableLenis]);

	return (
		<>
			{shouldEnableLenis && (
				<style dangerouslySetInnerHTML={{ __html: `
					html.lenis, html.lenis body {
						height: auto;
					}
					.lenis.lenis-smooth {
						scroll-behavior: auto !important;
					}
					.lenis.lenis-smooth [data-lenis-prevent] {
						overscroll-behavior: contain;
					}
					.lenis.lenis-stopped {
						overflow: hidden;
					}
					.lenis.lenis-scrolling iframe {
						pointer-events: none;
					}
				`}} />
			)}
			{children}
		</>
	);
}
