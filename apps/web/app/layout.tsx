import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "@rainbow-me/rainbowkit/styles.css";
import "./globals.css";
import { Providers } from "./providers";
import { Header } from "@/components/layout/Header";
import { Footer } from "@/components/layout/Footer";
import { TestnetBanner } from "@/components/layout/TestnetBanner";
import { ChainGate } from "@/components/layout/ChainGate";
import { APP_NAME } from "@/lib/config";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: `${APP_NAME} - Swap, earn and explore`,
  description: "A decentralized exchange. Swap tokens, provide liquidity and track the markets across networks.",
};
export const viewport: Viewport = { themeColor: "#040406", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} antialiased`}>
      <body className="flex min-h-screen flex-col">
        <Providers>
          <TestnetBanner />
          <Header />
          <main className="mx-auto w-full max-w-7xl flex-1 px-4 pb-16 pt-6 sm:px-6 sm:pt-10"><ChainGate>{children}</ChainGate></main>
          <Footer />
        </Providers>
      </body>
    </html>
  );
}
