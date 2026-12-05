/** First 0.1.14 nightly build with the open-order fix. */
const OPEN_ORDER_FIX_NIGHTLY_BUILD = 5580;

/**
 * Whether the T3 Code server records every thread switch as an open (`thread.opens.openedAt`),
 * including a return to a recently viewed thread. Fixed upstream by pingdotgg/t3code 8c1f751027
 * (#47069): in `0.1.14-nightly` from build 5580, 0.1.14 stable and later. Older servers skip
 * returns, so the deck can't follow them.
 */
export function hasOpenOrderFix(serverVersion: string | undefined): boolean {
	const m = /^(\d+)\.(\d+)\.(\d+)(?:-(.+))?$/.exec(serverVersion ?? "");
	if (!m) return false;
	const [major, minor, patch] = [Number(m[1]), Number(m[2]), Number(m[3])];
	const cmp = major !== 0 ? major : minor !== 1 ? minor - 1 : patch - 14;
	if (cmp !== 0) return cmp > 0;
	const pre = m[4];
	if (pre === undefined) return true;
	const nightly = /^nightly\.\d+\.(\d+)$/.exec(pre);
	return nightly !== null && Number(nightly[1]) >= OPEN_ORDER_FIX_NIGHTLY_BUILD;
}
