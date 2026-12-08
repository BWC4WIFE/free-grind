import type Lenis from "lenis";

const IDLE_SETTLE_GRACE_MS = 180;
const VELOCITY_EPSILON = 0.01;

type ScrollTriggerTarget = Window | HTMLElement;

/**
 * Attaches an on-demand requestAnimationFrame driver to a Lenis instance.
 * Frames are scheduled only while Lenis is actively interpolating or shortly
 * after user/programmatic scroll input, dropping idle CPU/GPU usage to zero.
 */
export function startLenisIdleRaf(
	lenis: Lenis,
	target: ScrollTriggerTarget,
): () => void {
	let rafId: number | null = null;
	let disposed = false;
	let lastWakeAt = performance.now();

	const tick = (time: number) => {
		if (disposed) {
			rafId = null;
			return;
		}
		lenis.raf(time);
		const stillAnimating =
			Boolean(lenis.isScrolling) ||
			Math.abs(lenis.velocity) > VELOCITY_EPSILON ||
			performance.now() - lastWakeAt < IDLE_SETTLE_GRACE_MS;

		if (stillAnimating) {
			rafId = requestAnimationFrame(tick);
		} else {
			rafId = null;
		}
	};

	const wake = () => {
		if (disposed || document.hidden) return;
		lastWakeAt = performance.now();
		if (rafId === null) {
			rafId = requestAnimationFrame(tick);
		}
	};

	const onVisibilityChange = () => {
		if (document.hidden) {
			if (rafId !== null) {
				cancelAnimationFrame(rafId);
				rafId = null;
			}
		} else {
			wake();
		}
	};

	const listenerOptions: AddEventListenerOptions = { passive: true };
	target.addEventListener("wheel", wake, listenerOptions);
	target.addEventListener("scroll", wake, listenerOptions);
	target.addEventListener("touchstart", wake, listenerOptions);
	target.addEventListener("touchmove", wake, listenerOptions);
	target.addEventListener("pointerdown", wake, listenerOptions);
	window.addEventListener("keydown", wake, listenerOptions);
	window.addEventListener("resize", wake, listenerOptions);
	document.addEventListener("visibilitychange", onVisibilityChange);

	const unsubScroll = lenis.on("scroll", wake);
	const unsubVirtualScroll = lenis.on("virtual-scroll", wake);

	// Run initial settle frames on mount so geometry stabilizes, then stop until scrolled.
	wake();

	return () => {
		disposed = true;
		if (rafId !== null) {
			cancelAnimationFrame(rafId);
			rafId = null;
		}
		target.removeEventListener("wheel", wake, listenerOptions);
		target.removeEventListener("scroll", wake, listenerOptions);
		target.removeEventListener("touchstart", wake, listenerOptions);
		target.removeEventListener("touchmove", wake, listenerOptions);
		target.removeEventListener("pointerdown", wake, listenerOptions);
		window.removeEventListener("keydown", wake, listenerOptions);
		window.removeEventListener("resize", wake, listenerOptions);
		document.removeEventListener("visibilitychange", onVisibilityChange);
		unsubScroll();
		unsubVirtualScroll();
	};
}

/**
 * Returns true when running on a primary touch device without a fine pointer
 * (e.g. Android/iOS phones and tablets), where native touch scrolling should
 * bypass Lenis when `smoothTouch` is disabled.
 */
export function isTouchOnlyDevice(): boolean {
	if (typeof window === "undefined") return false;
	const hasCoarse = window.matchMedia?.("(pointer: coarse)").matches ?? false;
	const hasFine = window.matchMedia?.("(any-pointer: fine)").matches ?? false;
	if (hasCoarse && !hasFine) return true;
	return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
}
