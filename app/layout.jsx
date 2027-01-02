import './globals.css'
import { headers } from 'next/headers'
import { FORTRESS_CEO_HOSTS, RODCROFT_HOSTS, isRodcroftHost } from '@/lib/hostApps'
import { publishedBuildId } from '@/lib/publishedBuild'
import HostDocumentTitle from '@/components/fortress/HostDocumentTitle'
import OfflineAppBootstrap from '@/components/project/OfflineAppBootstrap'

// Browsers only install from a manifest link inside <head>. Streamed metadata can land in <body>.
const MANIFEST_SCRIPT = `(function(){var h=location.hostname.toLowerCase(),p=location.pathname;var r=${JSON.stringify([...RODCROFT_HOSTS])}.indexOf(h)>=0||(${JSON.stringify([...FORTRESS_CEO_HOSTS])}.indexOf(h)<0&&(p==='/project'||p.indexOf('/project/')===0));var l=document.head.querySelector('link[rel="manifest"]');if(!l){l=document.createElement('link');l.rel='manifest';document.head.appendChild(l);}l.href=r?'/rodcroft.webmanifest':'/manifest.webmanifest';window.addEventListener('beforeinstallprompt',function(e){var q=location.pathname;if(r||q.indexOf('/project/')===0){e.preventDefault();window.__rodcroftInstall=e;}});})()`

export default function RootLayout({ children }) {
	return (
		<html lang="en" suppressHydrationWarning>
      <head>
        <meta name="rodcroft-build" content={publishedBuildId()} />
        <script dangerouslySetInnerHTML={{ __html: MANIFEST_SCRIPT }} />
      </head>
      <body className="min-h-dvh font-sans antialiased" style={{ backgroundColor: "#f4f4f5", color: "#09090b" }} suppressHydrationWarning>
        <HostDocumentTitle />
        <OfflineAppBootstrap />
				{children}
			</body>
    </html>
	)
}

export const viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  viewportFit: "cover",
  themeColor: "#18181b",
}

export async function generateMetadata() {
  const host = (await headers()).get('host') || ''
  const rodcroft = isRodcroftHost(host)
  const brand = rodcroft ? 'Rodcroft' : 'Fortress'
  return {
  title: {
    default: brand,
    template: `%s | ${brand}`,
  },
  description: rodcroft
    ? 'Rodcroft quantity survey and project dashboards — install to your home screen and keep working offline.'
    : 'Fortress — buy a website, upload photos, and open a fabrication app.',
  applicationName: brand,
  appleWebApp: {
    capable: true,
    title: brand,
    statusBarStyle: "default",
  },
  formatDetection: {
    telephone: false,
  },
  icons: rodcroft
    ? {
        icon: [
          { url: '/icons/rodcroft-192.png', sizes: '192x192', type: 'image/png' },
          { url: '/icons/rodcroft-512.png', sizes: '512x512', type: 'image/png' },
        ],
        apple: [{ url: '/icons/rodcroft-192.png', sizes: '192x192', type: 'image/png' }],
      }
    : {
        icon: [
          { url: '/favicon.svg', type: 'image/svg+xml' },
          { url: '/icons/fortress-192.png', sizes: '192x192', type: 'image/png' },
          { url: '/icons/fortress-512.png', sizes: '512x512', type: 'image/png' },
        ],
        apple: [{ url: '/icons/fortress-192.png', sizes: '192x192', type: 'image/png' }],
      },
  }
}
