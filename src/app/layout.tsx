import type { Metadata, Viewport } from "next";
import "@fontsource-variable/plus-jakarta-sans";
import "@fontsource-variable/fraunces";
import "./globals.css";
import ServiceWorkerRegister from "@/components/ServiceWorkerRegister";

export const metadata: Metadata = {
  title: "IMBS POS — Multi-cabang",
  description: "Sistem point of sale, back office, dan operasional multi-cabang.",
  manifest: "/manifest.webmanifest",
  icons: { icon: "/icon.svg", apple: "/icon.svg" },
  appleWebApp: { capable: true, statusBarStyle: "default", title: "IMBS POS" },
};

export const viewport: Viewport = {
  themeColor: "#342C76",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="id">
      <body className="grain min-h-dvh">
        {children}
        <ServiceWorkerRegister />
      </body>
    </html>
  );
}
