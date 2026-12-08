import { NextResponse } from "next/server"
import { isFortressCeoHost, isRodcroftHost, RODCROFT_PROJECT_PATH } from "@/lib/hostApps"

function isAsset(pathname) {
  return (
    pathname.startsWith("/_next") ||
    pathname.startsWith("/api") ||
    pathname === "/favicon.ico" ||
    pathname === "/favicon.svg" ||
    pathname === "/sw.js" ||
    pathname === "/manifest.webmanifest" ||
    /\.[a-z0-9]+$/i.test(pathname)
  )
}

export function middleware(request) {
  const host = request.headers.get("host") || ""
  const { pathname } = request.nextUrl

  if (isRodcroftHost(host)) {
    // Any Rodcroft project can open. Only the bare home address goes to Chadcombe.
    const isProjectPath = pathname === "/project" || pathname.startsWith("/project/")
    if (isAsset(pathname) || isProjectPath) {
      return NextResponse.next()
    }
    const url = request.nextUrl.clone()
    url.pathname = RODCROFT_PROJECT_PATH
    url.search = ""
    return NextResponse.redirect(url)
  }

  if (isFortressCeoHost(host)) {
    const rodcroftOnFortress =
      pathname === RODCROFT_PROJECT_PATH ||
      pathname.startsWith(`${RODCROFT_PROJECT_PATH}/`) ||
      pathname === "/site/rodcroft" ||
      pathname.startsWith("/site/rodcroft/")
    if (rodcroftOnFortress) {
      const url = request.nextUrl.clone()
      url.pathname = "/"
      url.search = ""
      return NextResponse.redirect(url)
    }
  }

  return NextResponse.next()
}

export const config = {
  matcher: ["/((?!_next/static|_next/image).*)"],
}
