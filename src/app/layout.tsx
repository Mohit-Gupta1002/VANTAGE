import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "VANTAGE — Opportunity Intelligence Platform",
  description:
    "AI-powered Opportunity Intelligence Platform that discovers, evaluates, connects, and prioritizes opportunities using historical intelligence, current signals, cross-domain analysis, future scenarios, and personal fit.",
  icons: {
    icon: "/favicon.ico",
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className="dark h-full antialiased">
      <body className="min-h-full bg-[#07090e] text-[#f8fafc] font-sans">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[100] focus:px-3 focus:py-2 focus:rounded-lg focus:bg-cyan-500 focus:text-black focus:font-bold focus:text-xs"
        >
          Skip to main workspace
        </a>
        {children}
      </body>
    </html>
  );
}
