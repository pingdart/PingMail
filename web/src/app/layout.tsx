import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "PingDart Mail — Self-Hosted Email & Webmail",
  description: "Open-source self-hosted email server and webmail platform",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-slate-50 text-slate-900 antialiased dark:bg-[#06131c] dark:text-slate-100">
        {children}
      </body>
    </html>
  );
}
