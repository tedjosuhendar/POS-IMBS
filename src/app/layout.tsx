import type { Metadata, Viewport } from "next";
import "@fontsource-variable/plus-jakarta-sans";
import "@fontsource-variable/fraunces";
import "./globals.css";

export const metadata: Metadata = {
  title: "IMBS POS — Multi-cabang",
  description: "Sistem point of sale, back office, dan operasional multi-cabang.",
};

export const viewport: Viewport = {
  themeColor: "#342C76",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="id">
      <body className="grain min-h-dvh">{children}</body>
    </html>
  );
}
