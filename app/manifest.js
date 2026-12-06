import { headers } from "next/headers"
import { appHomeForHost, isRodcroftHost } from "@/lib/hostApps"

/** Each domain installs only its own app. */
export default async function manifest() {
  const host = (await headers()).get("host") || ""
  const rodcroft = isRodcroftHost(host)
  const brand = rodcroft ? "Rodcroft" : "Fortress"
  return {
    id: "/",
    name: brand,
    short_name: brand,
    description: rodcroft
      ? "Rodcroft quantity survey, valuations, rate build-up, and site tools — works offline after install."
      : "Fortress — buy a website, upload photos, and open a fabrication app.",
    start_url: appHomeForHost(host),
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#f4f4f5",
    theme_color: "#18181b",
    categories: ["business", "productivity"],
    icons: rodcroft
      ? [
          { src: "/icons/rodcroft-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "/icons/rodcroft-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          { src: "/icons/rodcroft-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ]
      : [
          { src: "/icons/fortress-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "/icons/fortress-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          { src: "/icons/fortress-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
  }
}
