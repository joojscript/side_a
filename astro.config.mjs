import { defineConfig } from "astro/config";
import node from "@astrojs/node";
import tailwindcss from "@tailwindcss/vite";

/**
 * The desktop app runs a copy of dist/server from inside an installed package, where there is no node_modules
 * to resolve imports against. Bundle the server's dependencies into it when building so it is
 * self-contained, except for two that cannot be bundled:
 * - `sql.js` is CommonJS that needs `__dirname`; scripts/prepare-desktop.mjs ships it beside the server.
 * - `sharp` is a native, optional image service the app does not use.
 */
const bundleServerDependencies = {
	name: "side-a:bundle-server-dependencies",
	hooks: {
		"astro:config:setup": ({ command, updateConfig }) => {
			if (command !== "build") return;
			updateConfig({
				vite: { ssr: { noExternal: [/^(?!(sql\.js|sharp)(\/|$))/], external: ["sql.js", "sharp"] } },
			});
		},
	},
};

export default defineConfig({
	output: "server",
	adapter: node({ mode: "standalone" }),
	integrations: [bundleServerDependencies],
	vite: { plugins: [tailwindcss()] },
});
