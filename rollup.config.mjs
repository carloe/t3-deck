import commonjs from "@rollup/plugin-commonjs";
import nodeResolve from "@rollup/plugin-node-resolve";
import terser from "@rollup/plugin-terser";
import typescript from "@rollup/plugin-typescript";
import { createRequire } from "node:module";
import path from "node:path";
import url from "node:url";

const isWatching = !!process.env.ROLLUP_WATCH;
const sdPlugin = "com.relaunch.t3-deck.sdPlugin";

/**
 * @type {import('rollup').RollupOptions}
 */
const config = {
	input: "src/plugin.ts",
	onwarn(warning, warn) {
		// Third-party noise we can't act on: zod ships misplaced /*@__PURE__*/ comments and an internal import cycle.
		const inDeps = (id) => typeof id === "string" && id.includes("node_modules");
		if (warning.code === "INVALID_ANNOTATION" && inDeps(warning.id)) return;
		if (warning.code === "CIRCULAR_DEPENDENCY" && (warning.ids ?? []).every(inDeps)) return;
		warn(warning);
	},
	output: {
		file: `${sdPlugin}/bin/plugin.js`,
		sourcemap: isWatching,
		sourcemapPathTransform: (relativeSourcePath, sourcemapPath) => {
			return url.pathToFileURL(path.resolve(path.dirname(sourcemapPath), relativeSourcePath)).href;
		}
	},
	plugins: [
		{
			name: "watch-externals",
			buildStart: function () {
				this.addWatchFile(`${sdPlugin}/manifest.json`);
			},
		},
		{
			// opentype.js has no "exports" map; node-resolve would pick its ESM build ("module"), which has no
			// default export, while src/render/font.ts default-imports it the way Node's ESM loader sees it.
			// Bundle the CommonJS build instead so the bundle and Node (tsx, tests) agree.
			name: "opentype-cjs",
			resolveId(id) {
				return id === "opentype.js" ? createRequire(import.meta.url).resolve("opentype.js") : null;
			},
		},
		typescript({
			mapRoot: isWatching ? "./" : undefined
		}),
		nodeResolve({
			browser: false,
			exportConditions: ["node"],
			preferBuiltins: true
		}),
		commonjs(),
		!isWatching && terser(),
		{
			name: "emit-module-package-file",
			generateBundle() {
				this.emitFile({ fileName: "package.json", source: `{ "type": "module" }`, type: "asset" });
			}
		}
	]
};
export default config;
