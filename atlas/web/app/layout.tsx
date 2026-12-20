import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Türkiye 3B Sismik Atlas · Türkiye 3D Seismic Atlas",
  description:
    "Gerçek deprem kataloglarından Türkiye altındaki sismisitenin üç boyutlu istatistiksel yeniden yapılandırması. " +
    "Three-dimensional statistical reconstruction of seismicity beneath Türkiye from real earthquake catalogs.",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, maximumScale: 1, themeColor: "#05080f" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="tr">
      <body>{children}</body>
    </html>
  );
}
