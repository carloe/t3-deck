/** Every colour in the design brief and boards, by role. */
export const C = {
	keyBg: "#08090B",
	border: "#23262D",
	idleBorder: "#3A4150",
	selected: "#E6E9EF",

	// Name and footer text
	projectText: "#F2F4F8",
	titleText: "#B8C0CE",
	dimProjectText: "#9AA2B1",
	dimTitleText: "#7E8796",
	footerText: "#9AA2B1",
	badgeBorder: "#3A4150",

	// APPROVE / ASK (and ARMED key fill)
	attentionBg: "#FF9F43",
	attentionInk: "#1C1105",
	// FAILED / OFFLINE
	failedBg: "#3A1717",
	failedFg: "#FF8A8A",
	failedBorder: "#7A2E2E",
	// DONE
	doneBg: "#5AB8FF",
	doneInk: "#04131F",
	// WORKING
	workingBg: "#2F3541",
	workingFg: "#C3CAD6",
	workingName: "#9AA2B1",
	// IDLE
	idleFg: "#8B93A3",
	// IDLE, recently finished (your turn)
	freshIdleBg: "#C3CAD6",
	freshIdleInk: "#0B0D11",
	freshIdleBorder: "#8B93A3",
	// UPDATE / STALE / SIGN IN
	warnBg: "#2E2610",
	warnFg: "#E8C46A",
	warnBorder: "#5C4A1E",

	// LIVE count colours
	liveWaiting: "#FFB877",
	liveDone: "#8FCBFF",
	liveWorking: "#9AA2B1",
	liveBand: "#5ED39A",

	// NEXT
	nextBand: "#FFB877",
	nextBig: "#FF9F43",
	nextBorder: "#7A4A1E",
	// CLEAR
	clearFg: "#5ED39A",
	clearBorder: "#2A5C44",
	// BACK / PROJECTS / ALL (active filter or mode)
	activeBorder: "#9CC4FF",
} as const;
