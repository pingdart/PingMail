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
    <html lang="en" className="dark">
      <body className="min-h-screen bg-[#06131c] text-slate-100 antialiased">
        {children}
      </body>
    </html>
  );
}
