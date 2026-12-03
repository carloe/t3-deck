export type SymbolName =
	| "alert" | "ask" | "cross" | "check" | "moon" | "plus" | "plugOff" | "update" | "clock" | "key"
	| "more" | "next" | "grid" | "lines" | "stop" | "pulse" | "target";

/** Path data on a 24 grid, copied verbatim from boards/KeyStates.dc.html and boards/Prototype.dc.html (`const I`). */
export const SYMBOLS: Record<SymbolName, string> = {
	alert: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18zM12 7.5v5.5M12 16.5v.5",
	ask: "M4 5h16v11h-9l-5 4v-4H4zM9 10.5h.01M12 10.5h.01M15 10.5h.01",
	cross: "M6 6l12 12M18 6L6 18",
	check: "M5 12.5l4.5 4.5L19 7",
	moon: "M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z",
	plus: "M12 5v14M5 12h14",
	plugOff: "M9 3v5M15 3v5M7 8h10v3a5 5 0 0 1-10 0zM12 16v5M4 4l16 16",
	update: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18zM12 8v8M8.5 12.5L12 16l3.5-3.5",
	clock: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18zM12 7v5l3 2",
	key: "M8 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8zM12 12h9M18 12v3M21 12v2",
	more: "M7 6l6 6-6 6M13 6l6 6-6 6",
	next: "M4 12h12M11 6l6 6-6 6",
	grid: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z",
	lines: "M4 6h16M4 12h11M4 18h7",
	stop: "M8 3h8l5 5v8l-5 5H8l-5-5V8zM9 9l6 6M15 9l-6 6",
	pulse: "M3 12h4l2-5 4 10 2-5h6",
	target: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18zM12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6z",
};
