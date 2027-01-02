import { defineConfig, type Plugin } from "vite";
import { rolldown } from "rolldown";
import vinext from "vinext";
import { cloudflare } from "@cloudflare/vite-plugin";

const buildId = `cf-${Date.now().toString(36)}`;

/** The Next build writes /sw.js through webpack. The Cloudflare build bundles it here. */
function serviceWorker(): Plugin {
  return {
    name: "rodcroft-service-worker",
    apply: "build",
    applyToEnvironment: (environment) => environment.name === "client",
    async generateBundle(_options, output) {
      // Lazy page scripts are not listed in saved HTML, so the worker gets the full list.
      const assets = Object.keys(output)
        .filter((file) => /^_next\/static\/.+\.(js|css)$/.test(file))
        .map((file) => `/${file}`);
      const bundle = await rolldown({
        input: "app/sw.js",
        platform: "browser",
        transform: {
          define: {
            "process.env.NODE_ENV": JSON.stringify("production"),
            "self.__SW_MANIFEST": "[]",
            "self.__RODCROFT_BUILD_ID": JSON.stringify(buildId),
            "self.__RODCROFT_ASSETS": JSON.stringify(assets.join(",")),
          },
        },
      });
      const generated = await bundle.generate({ format: "iife", minify: true });
      await bundle.close();
      this.emitFile({ type: "asset", fileName: "sw.js", source: generated.output[0].code });
    },
  };
}

export default defineConfig(({ command }) => ({
  define:
    command === "build"
      ? { "process.env.RODCROFT_BUILD_ID": JSON.stringify(buildId) }
      : undefined,
  plugins: [
    vinext(),
    cloudflare({
      viteEnvironment: {
        name: "rsc",
        childEnvironments: ["ssr"],
      },
    }),
    serviceWorker(),
  ],
}));
