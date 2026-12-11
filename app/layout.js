import { JetBrains_Mono, Plus_Jakarta_Sans } from "next/font/google";
import Pwa from "./pwa";
import "./globals.css";

const sans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-sans",
  display: "swap",
});

const mono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-mono",
  display: "swap",
});

export const metadata = {
  title: "Gumô Flow — Vendas e estoque",
  description: "Orçamentos, catálogo e estoque para qualquer ramo.",
  applicationName: "Gumô Flow",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    title: "Gumô Flow",
    statusBarStyle: "default",
  },
  icons: {
    icon: [
      { url: "/brand/favicon.svg", type: "image/svg+xml" },
      { url: "/brand/icone-192.png", sizes: "192x192", type: "image/png" },
      { url: "/brand/favicon.ico", sizes: "any" },
    ],
    apple: "/brand/apple-touch-180.png",
  },
};

export const viewport = {
  themeColor: "#2563eb",
  viewportFit: "cover",
};

export default function RootLayout({ children }) {
  return (
    <html lang="pt-BR" className={`${sans.variable} ${mono.variable}`}>
      <body>
        {children}
        <Pwa />
      </body>
    </html>
  );
}
