import path from "node:path"
import { fileURLToPath } from "node:url"
import withSerwistInit from "@serwist/next"

const rootDir = path.dirname(fileURLToPath(import.meta.url))
const tesseractBrowserWorker = path.join(
  rootDir,
  "node_modules/tesseract.js/src/worker/browser/index.js",
)

const withSerwist = withSerwistInit({
  swSrc: "app/sw.js",
  swDest: "public/sw.js",
  // Keep SW off in local turbopack/dev; production `next build --webpack` generates it.
  disable: process.env.NODE_ENV === "development",
})

/** @type {import('next').NextConfig} */
const nextConfig = {
  allowedDevOrigins: ['127.0.0.1', 'localhost'],
  serverExternalPackages: ["better-sqlite3", "pg"],
  // tesseract.js main entry requires ./worker/node (node-fetch → whatwg-url).
  // Force the browser worker for client/Turbopack so SSR never pulls Node deps.
  turbopack: {
    resolveAlias: {
      "tesseract.js/src/worker/node": {
        browser: "tesseract.js/src/worker/browser",
      },
      "tesseract.js/src/worker/node/index.js": {
        browser: "tesseract.js/src/worker/browser/index.js",
      },
      "node-fetch": {
        browser: "./lib/emptyBrowserModule.js",
      },
      "whatwg-url": {
        browser: "./lib/emptyBrowserModule.js",
      },
    },
  },
  env: {
    NEXT_PUBLIC_GROVE_CODE_CHANNEL:
      process.env.VERCEL || process.env.VERCEL_ENV ? "live" : "local",
  },
  devIndicators: {
    position: "bottom-right",
  },
  experimental: {
    optimizePackageImports: ["jspdf", "jspdf-autotable", "xlsx", "heic2any"],
  },
  onDemandEntries: {
    // Keep compiled pages warm longer so dashboard hops don't recompile.
    maxInactiveAge: 15 * 60 * 1000,
    pagesBufferLength: 32,
  },
  async redirects() {
    const rodcroftHosts = [
      "rodcroft-fortress.vercel.app",
      "rodcroft.fortress.vercel.app",
      "rodcroft.vercel.app",
    ]
    const fortressCeoHosts = [
      "fortress-zw.vercel.app",
      "www.fortress-zw.vercel.app",
      "fortress-zw.com",
      "www.fortress-zw.com",
      "fortress-zw.co.zw",
      "www.fortress-zw.co.zw",
    ]
    return [
      ...rodcroftHosts.map((host) => ({
        source: "/",
        has: [{ type: "host", value: host }],
        destination: "/project/p-1789313935790",
        permanent: false,
      })),
      ...fortressCeoHosts.flatMap((host) => [
        {
          source: "/project/p-1789313935790",
          has: [{ type: "host", value: host }],
          destination: "/",
          permanent: false,
        },
        {
          source: "/project/p-1789313935790/:path*",
          has: [{ type: "host", value: host }],
          destination: "/",
          permanent: false,
        },
      ]),
      {
        source: "/favicon.ico",
        destination: "/favicon.svg",
        permanent: true,
      },
      {
        source: "/project/:projectId/dashboard/goods-acquired/:path*",
        destination: "/project/:projectId/dashboard/goods-requested/:path*",
        permanent: true,
      },
      {
        source: "/project/:projectId/dashboard/plant-on-site/plant-operators",
        destination: "/project/:projectId/dashboard/safety-health/plant-register",
        permanent: false,
      },
      {
        source: "/project/:projectId/dashboard/plant-on-site/plant-operators/:monthId",
        destination: "/project/:projectId/dashboard/safety-health/plant-register/:monthId",
        permanent: false,
      },
      {
        source: "/project/:projectId/dashboard/material-schedule/daily/:path*",
        destination: "/project/:projectId/dashboard/fuel-schedule/fuel-on-site/daily/:path*",
        permanent: false,
      },
      {
        source: "/project/:projectId/dashboard/material-schedule/daily",
        destination: "/project/:projectId/dashboard/fuel-schedule/fuel-on-site/daily",
        permanent: false,
      },
      {
        source: "/project/:projectId/dashboard/material-schedule/weekly/:path*",
        destination: "/project/:projectId/dashboard/fuel-schedule/fuel-on-site/weekly/:path*",
        permanent: false,
      },
      {
        source: "/project/:projectId/dashboard/material-schedule/weekly",
        destination: "/project/:projectId/dashboard/fuel-schedule/fuel-on-site/weekly",
        permanent: false,
      },
      {
        source: "/project/:projectId/dashboard/material-schedule/monthly/:path*",
        destination: "/project/:projectId/dashboard/fuel-schedule/fuel-on-site/monthly/:path*",
        permanent: false,
      },
      {
        source: "/project/:projectId/dashboard/material-schedule/monthly",
        destination: "/project/:projectId/dashboard/fuel-schedule/fuel-on-site/monthly",
        permanent: false,
      },
      {
        source: "/project/:projectId/dashboard/material-schedule/project-to-date",
        destination: "/project/:projectId/dashboard/fuel-schedule/fuel-on-site/project-to-date",
        permanent: false,
      },
      {
        source: "/project/:projectId/dashboard/material-schedule/material-requested/:path*",
        destination: "/project/:projectId/dashboard/fuel-schedule/fuel-requested/:path*",
        permanent: false,
      },
      {
        source: "/project/:projectId/dashboard/material-schedule/material-requested",
        destination: "/project/:projectId/dashboard/fuel-schedule/fuel-requested",
        permanent: false,
      },
      {
        source: "/project/:projectId/dashboard/material-schedule/material-on-site/:path*",
        destination: "/project/:projectId/dashboard/fuel-schedule/fuel-on-site/:path*",
        permanent: false,
      },
      {
        source: "/project/:projectId/dashboard/material-schedule/material-on-site",
        destination: "/project/:projectId/dashboard/fuel-schedule/fuel-on-site",
        permanent: false,
      },
      {
        source: "/project/:projectId/dashboard/material-schedule/material-analysis/:path*",
        destination: "/project/:projectId/dashboard/fuel-schedule/fuel-analysis/:path*",
        permanent: false,
      },
      {
        source: "/project/:projectId/dashboard/material-schedule/material-analysis",
        destination: "/project/:projectId/dashboard/fuel-schedule/fuel-analysis",
        permanent: false,
      },
    ]
  },
  webpack: (config, { dev, isServer }) => {
    config.resolve = config.resolve || {}
    config.resolve.alias = {
      ...config.resolve.alias,
      "tesseract.js/src/worker/node": tesseractBrowserWorker,
      "tesseract.js/src/worker/node/index.js": tesseractBrowserWorker,
    }
    if (!isServer) {
      config.resolve.fallback = {
        ...config.resolve.fallback,
        "node-fetch": false,
        "whatwg-url": false,
        fs: false,
        path: false,
        http: false,
        https: false,
        zlib: false,
        url: false,
      }
    }

    if (dev) {
      config.cache = {
        type: "filesystem",
        buildDependencies: {
          config: [fileURLToPath(import.meta.url)],
        },
      }

      config.watchOptions = {
        ...config.watchOptions,
        aggregateTimeout: 400,
        ignored: [
          "**/.next/**",
          "**/node_modules/**",
          "**/components/icon/icons.js",
          "**/data/*.local.json",
          "**/data/_tmp-*.json",
          "**/data/*.db",
          "**/data/*.sqlite",
        ],
      }
    }

    return config
  },
}

export default withSerwist(nextConfig)
