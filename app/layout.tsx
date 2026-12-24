import type { Metadata, Viewport } from "next";
import "@fontsource-variable/overpass";
import "@fontsource/overpass-mono/400.css";
import "@fontsource/overpass-mono/700.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "Second Click",
  description: "Push the same reset link through twice. If the gate opens the second time, that is a proven hole.",
};

export const viewport: Viewport = {
  themeColor: "#14130F",
  colorScheme: "light",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
