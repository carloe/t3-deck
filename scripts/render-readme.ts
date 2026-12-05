// Dev-only: draws the README images in docs/images/ with the plugin's own key renderer, laid out as an MK.2.
// Usage: npm run render:readme
import { mkdirSync, writeFileSync } from "node:fs";
import { Resvg } from "@resvg/resvg-js";
import { liveLines } from "../src/core/live.js";
import type { ProjectKey } from "../src/core/projects.js";
import type { DeckState, DerivedThread } from "../src/core/types.js";
import type { KeyFace } from "../src/render/face.js";
import { BLANK, controlFace, liveFace, projectFace, promptFace, targetFace, threadFace } from "../src/render/faces.js";
import { loadFonts } from "../src/render/font.js";
import { renderSvg } from "../src/render/svg.js";

const NOW = Date.parse("2026-01-01T12:00:00Z");
const fonts = loadFonts("com.relaunch.t3-deck.sdPlugin/fonts");
const OUT = "docs/images";
mkdirSync(OUT, { recursive: true });

function thread(project: string, title: string, state: DeckState, ageSec: number, o: Partial<DerivedThread> = {}): DerivedThread {
	const iso = new Date(NOW - ageSec * 1000).toISOString();
	return {
		id: `${project}-${title}`, openId: `${project}-${title}`, projectId: project, projectTitle: project, title, state,
		bucket: 3, since: iso, blinks: false, seen: false, usageLimitResetAt: null, badge: "C", pinned: false, updatedAt: iso,
		activeRunId: null, openedAt: null, listed: true, fresh: false, shown: true, counted: true, ...o,
	};
}

const T = {
	approve: thread("atlas", "Window ordering", "APPROVE", 360),
	ask: thread("compiler", "Remote llama monitor", "ASK", 120),
	failed: thread("dashboard", "Key renderer", "FAILED", 240, { badge: "X" }),
	done1: thread("atlas-web", "Max-width layout", "DONE", 60),
	done2: thread("atlas", "Duotone settings", "DONE", 540),
	working1: thread("orchestrator", "Menu bar clock", "WORKING", 840),
	working2: thread("compiler", "HIG review", "WORKING", 180, { badge: "X" }),
	idle1: thread("relay", "Rate limits", "IDLE", 3600, { badge: "X" }),
	idle2: thread("prism", "Test coverage", "IDLE", 7200),
};
const selected = T.working1;
const o = { selected: false, now: NOW, blink: false, animate: false, drawIn: false };
const slot = (t: DerivedThread): KeyFace => threadFace(t, { ...o, selected: t === selected });
const project = (p: ProjectKey): KeyFace => projectFace(p, { now: NOW, blink: false, animate: false });

const bottomRow = (projects: KeyFace, prompts: KeyFace): KeyFace[] => [
	controlFace("NEXT", "atlas"),
	projects,
	controlFace("STOP", "2 taps"),
	prompts,
	liveFace(liveLines({ waiting: 2, done: 2, working: 2 })),
];
const promptsBack = (): KeyFace => {
	const f = controlFace("BACK", "home");
	return { ...f, band: f.band && { ...f.band, symbol: "lines" }, big: f.big && { ...f.big, symbol: "lines" } };
};

const home: KeyFace[] = [
	slot(T.approve), slot(T.ask), slot(T.failed), slot(T.done1), slot(T.done2),
	slot(T.working1), slot(T.working2), slot(T.idle1), slot(T.idle2), controlFace("MORE", "page 1/2"),
	...bottomRow(controlFace("PROJECTS", "6"), controlFace("PROMPTS", "")),
];
const projectsView: KeyFace[] = [
	project({ projectId: "atlas", title: "atlas", count: 2, top: T.approve }),
	project({ projectId: "compiler", title: "compiler", count: 2, top: T.ask }),
	project({ projectId: "dashboard", title: "dashboard", count: 1, top: T.failed }),
	project({ projectId: "atlas-web", title: "atlas-web", count: 1, top: T.done1 }),
	project({ projectId: "orchestrator", title: "orchestrator", count: 1, top: T.working1 }),
	project({ projectId: "relay", title: "relay", count: 1, top: T.idle1 }),
	project({ projectId: "prism", title: "prism", count: 1, top: T.idle2 }),
	BLANK, BLANK, BLANK,
	...bottomRow(controlFace("BACK", "home"), controlFace("PROMPTS", "")),
];
const prompts = ["Continue", "Test it", "Commit", "Review"];
const promptsView: KeyFace[] = [
	...prompts.map((p) => promptFace(p, selected.projectTitle)),
	...Array<KeyFace>(9 - prompts.length).fill(BLANK),
	targetFace(selected, NOW),
	...bottomRow(controlFace("PROJECTS", "6"), promptsBack()),
];

const KEY = 144;
const GAP = 22;
const PAD = 34;
const CAPTION = 64;
const DECK_W = PAD * 2 + KEY * 5 + GAP * 4;
const DECK_H = PAD * 2 + KEY * 3 + GAP * 2;

function deck(faces: KeyFace[], x: number, y: number, title: string, subtitle: string): string {
	let s = `<path d="${fonts.textPath(title, 800, 26, x + 6, y + 30)}" fill="#E6E9EF"/>`;
	s += `<path d="${fonts.textPath(subtitle, 500, 18, x + 6, y + 54)}" fill="#8A909C"/>`;
	const top = y + CAPTION;
	s += `<rect x="${x}" y="${top}" width="${DECK_W}" height="${DECK_H}" rx="28" fill="#1B1D21"/>`;
	s += `<rect x="${x + 6}" y="${top + 6}" width="${DECK_W - 12}" height="${DECK_H - 12}" rx="22" fill="#111215"/>`;
	faces.forEach((face, i) => {
		const kx = x + PAD + (i % 5) * (KEY + GAP);
		const ky = top + PAD + Math.floor(i / 5) * (KEY + GAP);
		const inner = renderSvg(face, fonts).replace(` width="${KEY}" height="${KEY}"`, ` x="${kx}" y="${ky}" width="${KEY}" height="${KEY}"`);
		s += `<g clip-path="url(#key${i})"><clipPath id="key${i}"><rect x="${kx}" y="${ky}" width="${KEY}" height="${KEY}" rx="14"/></clipPath>${inner}</g>`;
	});
	return s;
}

function write(name: string, panels: [KeyFace[], string, string][]): void {
	const M = 40;
	const w = M * 2 + panels.length * DECK_W + (panels.length - 1) * M;
	const h = M * 2 + CAPTION + DECK_H;
	const body = panels.map(([f, t, sub], i) => deck(f, M + i * (DECK_W + M), M, t, sub)).join("");
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" rx="24" fill="#0B0C0E"/>${body}</svg>`;
	writeFileSync(`${OUT}/${name}.png`, new Resvg(svg, { fitTo: { mode: "width", value: Math.round(w * 0.75) } }).render().asPng());
	console.log(`${OUT}/${name}.png`);
}

write("deck-home", [[home, "Home", "Who needs you, most urgent first. Press a key to open the thread."]]);
write("deck-projects", [[projectsView, "Projects", "One key per project; press one to show only its threads."]]);
write("deck-prompts", [[promptsView, "Prompts", "Saved prompts for the selected thread (bottom-right of the slots)."]]);
