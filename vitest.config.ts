import { defineConfig } from "vitest/config";

export default defineConfig({
	// Tests use legacy decorators only because @action is mocked as a pass-through; tsc/rollup use TC39 decorators.
	// The test transformer can't run TC39 decorators natively; compile them in legacy mode.
	// Safe for tests because the mocked @action decorator is a pass-through.
	oxc: { decorator: { legacy: true } },
	test: {
		include: ["test/**/*.test.ts"],
		environment: "node",
	},
});
