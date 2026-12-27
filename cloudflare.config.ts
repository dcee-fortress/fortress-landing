import { bindings, defineConfig, defineWorker } from "cf/config";

export default defineConfig({
  worker: defineWorker({
    name: "fortress-landing",
    entrypoint: "vinext/server/fetch-handler",
    compatibilityDate: "2026-12-22",
    compatibilityFlags: ["nodejs_compat"],
    assets: {
      htmlHandling: "none",
      notFoundHandling: "none",
      runWorkerFirst: [
        "/*",
        "!/_next/static/*",
        "!/*/_next/static/*",
        "!/sw.js",
        "!/rodcroft.webmanifest",
        "!/favicon.svg",
      ],
    },
    env: {
      ASSETS: bindings.assets(),
      DATABASE_URL: bindings.secret(),
      DIRECT_URL: bindings.secret(),
      POSTGRES_URL: bindings.secret(),
      POSTGRES_URL_NON_POOLING: bindings.secret(),
      GEMINI_API_KEY: bindings.secret(),
      GEMINI_MODEL: bindings.secret(),
      HYPERDRIVE: bindings.hyperdrive({
        id: "b1b6a14160364e1bae9ad542a9f8c1ba",
      }),
    },
  }),
});
