import { expandHome, type GlobalSettings } from "../../settings.js";
import { defaultT3Path, resolveCli, type CliCommand, type Platform } from "./cli-launch.js";

export type ExecFn = (file: string, args: string[], opts: { timeout: number; env?: Record<string, string> }) => Promise<{ stdout: string }>;

export interface TokenDeps {
	exec: ExecFn;
	fetch: typeof fetch;
	getSettings(): GlobalSettings;
	saveSettings(patch: Partial<GlobalSettings>): Promise<void>;
	logger: { info(m: string): void; warn(m: string): void; error(m: string): void };
	now(): number;
	/** Defaults to "darwin". Windows support is experimental. */
	platform?: Platform;
	/** Reads T3's Windows launcher (t3.cmd); only needed there. */
	readFile?(p: string): Promise<string>;
	processEnv?: Record<string, string | undefined>;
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
	private lastIssueAt?: number;
	private lastIssuePath?: string;
	private generation = 0;
	private pendingRevoke?: string;

	constructor(private readonly deps: TokenDeps) {}

	token(origin: string): Promise<TokenResult> {
		if (!this.inflight) {
			const p: Promise<TokenResult> = this.resolve(origin, this.generation).finally(() => {
				if (this.inflight === p) this.inflight = undefined;
			});
			this.inflight = p;
		}
		return this.inflight;
	}

	invalidate(): void {
		// Work started before this point must not be remembered or joined.
		this.generation++;
		this.checked = undefined;
		this.inflight = undefined;
	}

	private async resolve(origin: string, gen: number): Promise<TokenResult> {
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
			return this.remember(s.pastedToken, r.session, gen);
		}

		const token = s.issuedToken;
		if (token) {
			let expiresMs = s.issuedExpiresAt ? Date.parse(s.issuedExpiresAt) : NaN;
			let expiring = !(expiresMs - now > RENEW_WITHIN_MS);
			const c = this.checked;
			if (!expiring && c && c.token === token && now - c.at < CHECK_EVERY_MS) return { ok: true, token, scopes: c.scopes };
			const r = await this.check(origin, token);
			if (r.kind === "error") return { ok: false };
			if (r.kind === "valid" && !s.issuedSessionId) {
				// An issued token that was saved before its session was confirmed.
				try {
					await this.deps.saveSettings({ issuedSessionId: r.session.sessionId, issuedExpiresAt: r.session.expiresAt });
				} catch {
					this.deps.logger.warn("could not save the confirmed T3 session");
				}
				this.revokePending(r.session.sessionId);
				expiresMs = Date.parse(r.session.expiresAt);
				expiring = !(expiresMs - now > RENEW_WITHIN_MS);
			}
			if (r.kind === "valid" && !expiring) return this.remember(token, r.session, gen);
			// Rejected or about to expire: issue a new one; keep the old one if it still works.
			const issued = await this.issue(origin, s.issuedSessionId, gen);
			if (issued.ok) return issued;
			return r.kind === "valid" ? this.remember(token, r.session, gen) : issued;
		}

		return this.issue(origin, undefined, gen);
	}

	private remember(token: string, session: Session, gen: number): TokenResult {
		if (gen === this.generation) this.checked = { token, scopes: session.scopes, at: this.deps.now() };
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

	private async issue(origin: string, oldSessionId: string | undefined, gen: number): Promise<TokenResult> {
		const now = this.deps.now();
		const t3 = this.configuredCli();
		// One CLI issue per 30 s, unless the configured binary changed.
		if (this.lastIssueAt !== undefined && this.lastIssuePath === t3 && now - this.lastIssueAt < ISSUE_RETRY_MS) return { ok: false };
		this.lastIssueAt = now;
		this.lastIssuePath = t3;
		const fail = (why: string): TokenResult => {
			if (gen === this.generation) this.checked = undefined;
			this.deps.logger.warn(`T3 sign-in failed: ${why}`);
			return { ok: false };
		};

		const cmd = await this.cli();
		if ("error" in cmd) return fail(cmd.error);
		let stdout: string;
		try {
			({ stdout } = await this.deps.exec(
				cmd.file,
				[...cmd.args, "auth", "session", "issue", "--scope", "orchestration:read", "--scope", "orchestration:operate", "--label", "Stream Deck", "--ttl", "30d", "--token-only"],
				execOpts(cmd),
			));
		} catch {
			// The error text can carry CLI output, so it is not logged.
			return fail("the t3 command did not run");
		}
		const token = stdout.trim();
		if (token === "") return fail("the t3 command printed no token");

		const r = await this.check(origin, token);
		if (r.kind === "rejected") return fail("the new token was not accepted");
		if (r.kind === "error") {
			// Keep the token; the next call confirms it. The old session is not revoked yet.
			try {
				await this.deps.saveSettings({ issuedToken: token, issuedSessionId: "", issuedExpiresAt: "" });
			} catch {
				return fail("the new token could not be saved");
			}
			if (oldSessionId) this.pendingRevoke = oldSessionId;
			return fail("the new token could not be confirmed yet");
		}

		try {
			await this.deps.saveSettings({ issuedToken: token, issuedSessionId: r.session.sessionId, issuedExpiresAt: r.session.expiresAt });
		} catch {
			return fail("the new token could not be saved");
		}
		this.deps.logger.info("signed in to T3 Code");
		const result = this.remember(token, r.session, gen);

		if (oldSessionId && oldSessionId !== r.session.sessionId) this.revoke(oldSessionId);
		this.revokePending(r.session.sessionId);
		return result;
	}

	/** Revoke an old session left over from an unconfirmed issue (never the live one). */
	private revokePending(liveSessionId: string): void {
		const id = this.pendingRevoke;
		this.pendingRevoke = undefined;
		if (id && id !== liveSessionId) this.revoke(id);
	}

	/** Fire and forget; the result never depends on it. */
	private revoke(sessionId: string): void {
		const warn = () => this.deps.logger.warn(`could not revoke old T3 session ${sessionId}`);
		void this.cli()
			.then(async (cmd) => {
				if ("error" in cmd) return warn();
				await this.deps.exec(cmd.file, [...cmd.args, "auth", "session", "revoke", sessionId], execOpts(cmd));
			})
			.catch(warn);
	}

	/** The configured or default t3 path, as the throttle key (synchronous, so it is claimed before any await). */
	private configuredCli(): string {
		const s = this.deps.getSettings();
		return expandHome(s.t3Path.trim() || defaultT3Path(this.deps.platform ?? "darwin", s.t3Home));
	}

	private cli(): Promise<CliCommand | { error: string }> {
		const noFile = async (): Promise<string> => { throw new Error("no readFile"); };
		return resolveCli(this.deps.getSettings(), this.deps.platform ?? "darwin", this.deps.readFile ?? noFile, this.deps.processEnv ?? {});
	}
}

/** macOS keeps the exact options it always had; the env only travels with T3's Windows launcher. */
function execOpts(cmd: CliCommand): { timeout: number; env?: Record<string, string> } {
	return cmd.env ? { timeout: CLI_TIMEOUT_MS, env: cmd.env } : { timeout: CLI_TIMEOUT_MS };
}
