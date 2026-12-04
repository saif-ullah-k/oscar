import type { Metadata, Viewport } from "next";
import { Noto_Naskh_Arabic, Noto_Nastaliq_Urdu } from "next/font/google";
import "./globals.css";
import { LangProvider } from "@/components/LangProvider";
import { SwRegister } from "@/components/SwRegister";

/**
 * Sindhi is the primary language, so Naskh is the primary face. Nastaliq is
 * loaded alongside it for Urdu and selected in CSS off `html[data-lang]`.
 *
 * Both have real fallbacks: on a cheap Android with no signal the webfont may
 * never arrive, and the app still has to be readable.
 */
const naskh = Noto_Naskh_Arabic({
  subsets: ["arabic"],
  weight: ["400", "500", "700"],
  variable: "--font-noto-naskh",
  display: "swap",
  fallback: ["Noto Sans Arabic", "Segoe UI", "Tahoma", "sans-serif"],
});

const nastaliq = Noto_Nastaliq_Urdu({
  subsets: ["arabic"],
  weight: ["400", "500", "700"],
  variable: "--font-noto-nastaliq",
  display: "swap",
  fallback: ["Jameel Noori Nastaleeq", "Noto Naskh Arabic", "serif"],
});

export const metadata: Metadata = {
  title: "بينا نيٽ",
  description: "ليڊي هيلٿ ورڪر لاءِ آواز وارو ساٿي — سگنل کان سواءِ ڪم ڪري ٿو",
  applicationName: "بينا نيٽ",
  icons: {
    icon: [
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/icon-192.png", sizes: "192x192", type: "image/png" }],
  },
  appleWebApp: { capable: true, title: "بينا نيٽ", statusBarStyle: "default" },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // Never block zoom. Some workers need it, and nothing here reflows badly.
  maximumScale: 5,
  userScalable: true,
  themeColor: "#0a5c4d",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="sd"
      dir="rtl"
      data-lang="sd"
      className={`${naskh.variable} ${nastaliq.variable} h-full`}
    >
      <body className="min-h-full flex flex-col">
        <LangProvider>
          <SwRegister />
          {children}
        </LangProvider>
      </body>
    </html>
  );
}
