// Writes the manifest images: per action a 20 px list icon and a key image, plus the plugin's
// category and marketplace icons. Run from the repo root: `npm run icons`.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Resvg } from "@resvg/resvg-js";
import type { KeyFace } from "../src/render/face.js";
import { controlFace, liveFace, statusFace } from "../src/render/faces.js";
import { loadFonts } from "../src/render/font.js";
import { C } from "../src/render/palette.js";
import { renderSvg } from "../src/render/svg.js";
import { SYMBOLS, type SymbolName } from "../src/render/symbols.js";

const PLUGIN = "com.relaunch.t3-deck.sdPlugin";
const fonts = loadFonts(join(PLUGIN, "fonts"));

/** A white stroked symbol on transparent, for the action list and the category. */
function symbolIcon(symbol: SymbolName, size: number): string {
	return (
		`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24">` +
		`<path d="${SYMBOLS[symbol]}" fill="none" stroke="#FFFFFF" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>` +
		`</svg>`
	);
}

const slotIdle: KeyFace = { ...statusFace("T3"), footer: undefined };

/** Each action's list symbol and its idle face, shown until the plugin paints the key. */
const ACTIONS: Record<string, { symbol: SymbolName; face: KeyFace }> = {
	slot: { symbol: "alert", face: slotIdle },
	next: { symbol: "next", face: controlFace("NEXT", "") },
	projects: { symbol: "grid", face: controlFace("PROJECTS", "") },
	stop: { symbol: "stop", face: controlFace("STOP", "2 taps") },
	prompts: { symbol: "lines", face: controlFace("PROMPTS", "") },
	live: { symbol: "pulse", face: liveFace(null) },
};

function write(path: string, svg: string): void {
	mkdirSync(join(path, ".."), { recursive: true });
	writeFileSync(path, svg + "\n");
	console.log(path);
}

for (const [name, a] of Object.entries(ACTIONS)) {
	const dir = join(PLUGIN, "imgs", "actions", name);
	write(join(dir, "icon.svg"), symbolIcon(a.symbol, 20));
	write(join(dir, "key.svg"), renderSvg(a.face, fonts));
}

write(join(PLUGIN, "imgs", "plugin", "category-icon.svg"), symbolIcon("alert", 28));

// Marketplace / plugin icon: the needs-you symbol in the APPROVE colour on the key background.
// `streamdeck validate` requires the plugin Icon as PNG (256 @1x, 512 @2x), so it is rasterised here.
const marketplace =
	`<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">` +
	`<rect x="0" y="0" width="256" height="256" rx="40" fill="${C.keyBg}"/>` +
	`<g transform="translate(40 40) scale(7.3333)">` +
	`<path d="${SYMBOLS.alert}" fill="none" stroke="${C.attentionBg}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>` +
	`</g></svg>`;
for (const [suffix, width] of [["", 256], ["@2x", 512]] as const) {
	const path = join(PLUGIN, "imgs", "plugin", `marketplace${suffix}.png`);
	writeFileSync(path, new Resvg(marketplace, { fitTo: { mode: "width", value: width } }).render().asPng());
	console.log(path);
}
