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
    // "default": o texto da barra acompanha o tema e o conteúdo não passa por baixo dela.
    statusBarStyle: "default",
  },
  // O Next só emite `mobile-web-app-capable`; versões antigas do iOS exigem a tag da Apple.
  other: { "apple-mobile-web-app-capable": "yes" },
  icons: {
    icon: [{ url: "/favicon.svg?v=flow3", type: "image/svg+xml" }],
    shortcut: [{ url: "/favicon.svg?v=flow3", type: "image/svg+xml" }],
    apple: "/brand/apple-touch-180.png?v=flow4",
  },
};

export const viewport = {
  themeColor: "#2563EB",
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
