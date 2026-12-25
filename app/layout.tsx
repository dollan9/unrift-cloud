import type { Metadata, Viewport } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import { cookies } from "next/headers";
import { ToastProvider } from "@/components/ui/Toast";
import { normalizeTheme, THEME_COOKIE } from "@/lib/theme";
import "./globals.css";
import "./craft.css";
import "./workspace.css";
import "./premium.css";
import "./design-system.css";
import "./overhaul.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const jetbrains = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains",
  display: "swap",
  weight: ["400", "500"],
});

export const metadata: Metadata = {
  title: {
    default: "Unrift Cloud",
    template: "%s · Unrift Cloud",
  },
  description: "Private control panel for Unrift.",
  applicationName: "Unrift Cloud",
  robots: { index: false, follow: false, nocache: true },
  icons: {
    icon: [{ url: "/icon.svg", type: "image/svg+xml" }, { url: "/favicon.ico", sizes: "any" }],
  },
  manifest: "/manifest.webmanifest",
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#000000" },
    { media: "(prefers-color-scheme: dark)", color: "#000000" },
  ],
  width: "device-width",
  initialScale: 1,
};

export default async function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const store = await cookies();
  normalizeTheme(store.get(THEME_COOKIE)?.value);
  return (
    <html lang="en" data-theme="dark" suppressHydrationWarning>
      <body className={`${inter.variable} ${jetbrains.variable}`}>
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}
