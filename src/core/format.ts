/** At most n characters: longer strings keep the first n-1 and an ellipsis. */
export function cut(s: string, n: number): string {
	const chars = Array.from(s);
	return chars.length > n ? chars.slice(0, n - 1).join("") + "…" : s;
}

export function fit(s: string): string {
	return cut(s, 9);
}

export function formatAge(sinceIso: string, now: number): string {
	const secs = Math.floor((now - Date.parse(sinceIso)) / 1000);
	if (!(secs > 0)) return "0s";
	if (secs < 60) return `${secs}s`;
	const mins = Math.floor(secs / 60);
	if (mins < 60) return `${mins}m`;
	const hours = Math.floor(mins / 60);
	if (hours < 24) return `${hours}h`;
	return `${Math.floor(hours / 24)}d`;
}

export function formatClock(iso: string, tz?: string): string {
	return new Intl.DateTimeFormat("en-GB", {
		hour: "2-digit",
		minute: "2-digit",
		hourCycle: "h23",
		...(tz ? { timeZone: tz } : {}),
	}).format(new Date(iso));
}
