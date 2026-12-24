import type { Metadata, Viewport } from "next";
import "@fontsource-variable/rokkitt";
import "@fontsource/courier-prime/400.css";
import "@fontsource/courier-prime/700.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "Second Click",
  description: "Your reset link should work once. We click twice.",
};

export const viewport: Viewport = {
  themeColor: "#B9D4A8",
  colorScheme: "light",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
