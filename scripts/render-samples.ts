import { mkdirSync, writeFileSync } from "node:fs";
import { Resvg } from "@resvg/resvg-js";
import { liveLines } from "../src/core/live.js";
import type { ProjectKey } from "../src/core/projects.js";
import type { DeckState, DerivedThread } from "../src/core/types.js";
import type { KeyFace } from "../src/render/face.js";
import { armedFace, controlFace, flashFace, goneFace, liveFace, projectFace, promptFace, statusFace, targetFace, threadFace } from "../src/render/faces.js";
import { loadFonts } from "../src/render/font.js";
import { type Frame, renderSvg } from "../src/render/svg.js";

const NOW = Date.parse("2026-01-01T12:00:00Z");
const fonts = loadFonts("com.relaunch.t3-deck.sdPlugin/fonts");
const OUT = "out/samples";
mkdirSync(OUT, { recursive: true });

function thread(project: string, title: string, state: DeckState, ageSec: number, o: Partial<DerivedThread> = {}): DerivedThread {
	const iso = new Date(NOW - ageSec * 1000).toISOString();
	return {
		id: `${project}-${title}`, openId: `${project}-${title}`, projectId: project, projectTitle: project, title, state,
		bucket: 3, since: iso, blinks: false, seen: false, usageLimitResetAt: null, badge: "", pinned: false, updatedAt: iso,
		activeRunId: null, openedAt: null, listed: true, fresh: false, shown: true, counted: true, ...o,
	};
}

const atlas = thread("atlas", "Window ordering", "APPROVE", 360, { blinks: true, badge: "C" });
const compiler = thread("compiler", "Remote llama monitor", "ASK", 120, { blinks: true, badge: "C" });
const dashboard = thread("dashboard", "Key renderer", "FAILED", 240, { badge: "X" });
const atlasWeb = thread("atlas-web", "Max-width layout", "DONE", 60, { badge: "C" });
const orch = thread("orchestrator", "Menu bar clock", "WORKING", 840, { badge: "C" });
const relay = thread("relay", "Rate limits", "IDLE", 3600, { badge: "X" });
const projKey: ProjectKey = { projectId: "atlas", title: "atlas", count: 3, top: atlas };

const o = { selected: false, now: NOW, blink: false, animate: false, drawIn: false };
const samples: [string, KeyFace, Frame?][] = [];
const add = (name: string, face: KeyFace, frame?: Frame): void => void samples.push([name, face, frame]);

add("approve", threadFace(atlas, o));
add("ask", threadFace(compiler, o));
add("failed", threadFace(dashboard, o));
add("failed-seen", threadFace({ ...dashboard, seen: true }, o));
add("idle-fresh", threadFace({ ...relay, fresh: true }, o));
add("gone-settled", goneFace("SETTLED", "t3-deck", "Slot stickiness"));
add("gone-archived", goneFace("ARCHIVED", "relay", "Rate limits"));
add("gone-snoozed", goneFace("SNOOZED", "atlas", "Window ordering"));
add("done", threadFace(atlasWeb, o));
add("working", threadFace(orch, o));
add("idle", threadFace(relay, o));
add("approve-selected", threadFace(atlas, { ...o, selected: true }));
add("project", projectFace(projKey, { now: NOW, blink: false, animate: false }));
add("t3", statusFace("T3"));
add("offline", statusFace("OFFLINE"));
add("update", statusFace("UPDATE", "2"));
add("stale", statusFace("STALE", "45s"));
add("signin", statusFace("SIGN IN"));
add("more", controlFace("MORE", "page 1/2"));
add("next", controlFace("NEXT", "atlas"));
add("clear", controlFace("CLEAR", "nobody"));
add("projects", controlFace("PROJECTS", "7"));
add("back", controlFace("BACK", "home"));
add("all", controlFace("ALL", "atlas"));
add("stop", controlFace("STOP", "2 taps"));
add("prompts", controlFace("PROMPTS", ""));
add("armed", armedFace("atlas", 0.67));
add("refused", flashFace("REFUSED", "changed"));
add("sent", flashFace("SENT", "atlas"));
add("queued", flashFace("QUEUED", "atlas"));
add("prompt", promptFace("run tests", "atlas"));
add("target", targetFace(atlas, NOW));
add("live", liveFace(liveLines({ waiting: 3, done: 2, working: 3 })));
add("live-stale", liveFace(null, "STALE"));
add("live-offline", liveFace(null, "OFFLINE"));

// animation frames
add("approve-blinkdim", threadFace({ ...atlas }, { ...o, blink: true }), { blinkDim: true });
for (const r of [0, 1, 2, 3] as const) add(`working-ripple-f${r}`, threadFace(orch, { ...o, animate: true }), { ripple: r });
for (const d of [0, 1, 2] as const) add(`done-drawin-f${d}`, threadFace(atlasWeb, { ...o, drawIn: true }), { drawIn: d });
for (const b of [0, 1, 2] as const) add(`next-bounce-f${b}`, controlFace("NEXT", "atlas", { bounce: true }), { bounce: b });
for (const b of [1, 0.67, 0.33] as const) add(`armed-bar-${b}`, armedFace("atlas", b));

let errors = 0;
const rows: string[] = [];
for (const [name, face, frame] of samples) {
	try {
		const svg = renderSvg(face, fonts, frame);
		writeFileSync(`${OUT}/${name}.svg`, svg);
		for (const px of [144, 72]) {
			writeFileSync(`${OUT}/${name}-${px}.png`, new Resvg(svg, { fitTo: { mode: "width", value: px } }).render().asPng());
		}
		rows.push(`<figure><figcaption>${name}</figcaption><img src="${name}-72.png" width="72" height="72"><img src="${name}-144.png" width="144" height="144"></figure>`);
	} catch (e) {
		errors++;
		console.error(`FAILED ${name}:`, e);
	}
}
// Every face under the hardware's rounded mask (rx 14 measured on the deck; rx 17 is the boards' 12 %, a worst case).
function sheet(radius: number): string {
	const KEY = 144, GAP = 20, COLS = 8;
	const rows = Math.ceil(samples.length / COLS);
	const w = GAP + COLS * (KEY + GAP), h = GAP + rows * (KEY + GAP + 18);
	let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#2A2A2A"/>`;
	samples.forEach(([name, face, frame], i) => {
		const kx = GAP + (i % COLS) * (KEY + GAP), ky = GAP + Math.floor(i / COLS) * (KEY + GAP + 18);
		const inner = renderSvg(face, fonts, frame).replace(` width="${KEY}" height="${KEY}"`, ` x="${kx}" y="${ky}" width="${KEY}" height="${KEY}"`);
		s += `<rect x="${kx - 5}" y="${ky - 5}" width="${KEY + 10}" height="${KEY + 10}" rx="${radius + 5}" fill="#3C3C3C"/>`;
		s += `<g clip-path="url(#k${i})"><clipPath id="k${i}"><rect x="${kx}" y="${ky}" width="${KEY}" height="${KEY}" rx="${radius}"/></clipPath>${inner}</g>`;
		s += `<path d="${fonts.textPath(name, 500, 12, kx, ky + KEY + 16)}" fill="#999"/>`;
	});
	return s + "</svg>";
}
for (const r of [14, 17]) {
	writeFileSync(`${OUT}/sheet-r${r}.png`, new Resvg(sheet(r)).render().asPng());
	writeFileSync(`${OUT}/sheet-r${r}-device.png`, new Resvg(sheet(r), { fitTo: { mode: "zoom", value: 0.5 } }).render().asPng());
}

writeFileSync(
	`${OUT}/index.html`,
	`<!doctype html><meta charset="utf-8"><title>T3 Deck samples</title><style>
body{background:#0B0D10;color:#9aa;font:12px monospace;margin:16px}
main{display:flex;flex-wrap:wrap;gap:20px}
figure{margin:0;display:flex;flex-direction:column;gap:6px}
figure img{image-rendering:auto;margin-right:8px}
figure{flex-flow:row wrap;align-items:flex-end;width:260px}
figcaption{width:100%}
</style><main>${rows.join("\n")}</main>`,
);
console.log(`${samples.length - errors} samples rendered, ${errors} errors -> ${OUT}`);
if (errors) process.exit(1);
