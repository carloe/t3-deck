import { expandHome, type GlobalSettings } from "../../settings.js";

export type ExecFn = (file: string, args: string[], opts: { timeout: number }) => Promise<{ stdout: string }>;

export interface TokenDeps {
	exec: ExecFn;
	fetch: typeof fetch;
	getSettings(): GlobalSettings;
	saveSettings(patch: Partial<GlobalSettings>): Promise<void>;
	logger: { info(m: string): void; warn(m: string): void; error(m: string): void };
	now(): number;
}

export type TokenResult = { ok: true; token: string; scopes: string[] } | { ok: false };

const CHECK_EVERY_MS = 10 * 60_000;
const RENEW_WITHIN_MS = 3 * 86_400_000;
const ISSUE_RETRY_MS = 30_000;
const CLI_TIMEOUT_MS = 15_000;

type Session = { sessionId: string; expiresAt: string; scopes: string[] };
type Checked = { kind: "valid"; session: Session } | { kind: "rejected" } | { kind: "error" };

export class TokenManager {
	private inflight?: Promise<TokenResult>;
	private checked?: { token: string; scopes: string[]; at: number };
	private lastIssueFailure?: number;

	constructor(private readonly deps: TokenDeps) {}

	token(origin: string): Promise<TokenResult> {
		this.inflight ??= this.resolve(origin).finally(() => {
			this.inflight = undefined;
		});
		return this.inflight;
	}

	invalidate(): void {
		this.checked = undefined;
	}

	private async resolve(origin: string): Promise<TokenResult> {
		const s = this.deps.getSettings();
		const now = this.deps.now();

		if (s.pastedToken) {
			const c = this.checked;
			if (c && c.token === s.pastedToken && now - c.at < CHECK_EVERY_MS) return { ok: true, token: c.token, scopes: c.scopes };
			const r = await this.check(origin, s.pastedToken);
			if (r.kind !== "valid") {
				if (r.kind === "rejected") this.deps.logger.warn("pasted token was rejected by T3 Code");
				return { ok: false };
			}
			return this.remember(s.pastedToken, r.session);
		}

		const token = s.issuedToken;
		if (token) {
			const expiresMs = s.issuedExpiresAt ? Date.parse(s.issuedExpiresAt) : NaN;
			const expiring = !(expiresMs - now > RENEW_WITHIN_MS);
			const c = this.checked;
			if (!expiring && c && c.token === token && now - c.at < CHECK_EVERY_MS) return { ok: true, token, scopes: c.scopes };
			const r = await this.check(origin, token);
			if (r.kind === "error") return { ok: false };
			if (r.kind === "valid" && !expiring) return this.remember(token, r.session);
			// Rejected or about to expire: issue a new one; keep the old one if it still works.
			const issued = await this.issue(origin, s.issuedSessionId);
			if (issued.ok) return issued;
			return r.kind === "valid" ? this.remember(token, r.session) : issued;
		}

		return this.issue(origin, undefined);
	}

	private remember(token: string, session: Session): TokenResult {
		this.checked = { token, scopes: session.scopes, at: this.deps.now() };
		return { ok: true, token, scopes: session.scopes };
	}

	private async check(origin: string, token: string): Promise<Checked> {
		try {
			const res = await this.deps.fetch(`${origin}/api/auth/session`, {
				headers: { Authorization: `Bearer ${token}` },
				signal: AbortSignal.timeout(5000),
			});
			if (res.status === 401) return { kind: "rejected" };
			if (!res.ok) return { kind: "error" };
			const body = (await res.json()) as Partial<Session>;
			if (typeof body.sessionId !== "string" || typeof body.expiresAt !== "string") return { kind: "error" };
			const scopes = Array.isArray(body.scopes) ? body.scopes.filter((x): x is string => typeof x === "string") : [];
			return { kind: "valid", session: { sessionId: body.sessionId, expiresAt: body.expiresAt, scopes } };
		} catch {
			return { kind: "error" };
		}
	}

	private async issue(origin: string, oldSessionId: string | undefined): Promise<TokenResult> {
		const now = this.deps.now();
		if (this.lastIssueFailure !== undefined && now - this.lastIssueFailure < ISSUE_RETRY_MS) return { ok: false };
		const fail = (why: string): TokenResult => {
			this.lastIssueFailure = this.deps.now();
			this.checked = undefined;
			this.deps.logger.warn(`T3 sign-in failed: ${why}`);
			return { ok: false };
		};

		const t3 = this.deps.getSettings().t3Path.trim() || "~/.local/bin/t3";
		let stdout: string;
		try {
			({ stdout } = await this.deps.exec(
				expandHome(t3),
				["auth", "session", "issue", "--scope", "orchestration:read", "--scope", "orchestration:operate", "--label", "Stream Deck", "--ttl", "30d", "--token-only"],
				{ timeout: CLI_TIMEOUT_MS },
			));
		} catch {
			// The error text can carry CLI output, so it is not logged.
			return fail("the t3 command did not run");
		}
		const token = stdout.trim();
		if (token === "") return fail("the t3 command printed no token");

		const r = await this.check(origin, token);
		if (r.kind !== "valid") return fail("the new token was not accepted");

		await this.deps.saveSettings({ issuedToken: token, issuedSessionId: r.session.sessionId, issuedExpiresAt: r.session.expiresAt });
		this.lastIssueFailure = undefined;
		this.deps.logger.info("signed in to T3 Code");
		const result = this.remember(token, r.session);

		if (oldSessionId && oldSessionId !== r.session.sessionId) {
			try {
				await this.deps.exec(expandHome(t3), ["auth", "session", "revoke", oldSessionId], { timeout: CLI_TIMEOUT_MS });
			} catch {
				this.deps.logger.warn(`could not revoke old T3 session ${oldSessionId}`);
			}
		}
		return result;
	}
}
