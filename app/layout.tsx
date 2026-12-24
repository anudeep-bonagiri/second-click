import type { Metadata, Viewport } from "next";
import "@fontsource-variable/overpass";
import "@fontsource/overpass-mono/400.css";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL("https://anudeepb.tech"),
  title: "Second Click",
  description: "Second Click tests a password reset flow for three known holes. Push the same reset link through twice: if the gate opens the second time, that is a proven hole.",
};

export const viewport: Viewport = {
  themeColor: "#14130F",
  colorScheme: "light dark",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
