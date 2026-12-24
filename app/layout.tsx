import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Second Click",
  description:
    "An agent clicks your reset link twice and reports only what it proved.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
