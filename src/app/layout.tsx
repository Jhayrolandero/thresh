import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { AppShell } from "@/features/shell/presentation/app-shell";
import "./globals.css";

const geist = Geist({
  variable: "--font-geist",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
  weight: ["400", "500"],
});

export const metadata: Metadata = {
  title: "Treasury Steward",
  description: "Watch a Solana treasury and get told when something needs attention.",
};

export default function RootLayout({ children, sidebar }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geist.variable} ${geistMono.variable} dark h-full`}
    >
      <body className="min-h-full">
        <AppShell sidebar={sidebar}>{children}</AppShell>
      </body>
    </html>
  );
}
