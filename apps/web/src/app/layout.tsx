import type { Metadata } from "next";
import "@tablr/config";
import "./globals.css";

export const metadata: Metadata = {
  title: "Tablr | Find your next table",
  description: "Discover restaurants and book a table with Tablr.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
