import type { Metadata } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans, IBM_Plex_Sans_Devanagari } from "next/font/google";
import { ThemeProvider } from "@/components/ui/theme";
import "./globals.css";

const plexSans = IBM_Plex_Sans({ variable: "--font-plex-sans", subsets: ["latin"], weight: ["400", "500", "600", "700"] });
const plexMono = IBM_Plex_Mono({ variable: "--font-plex-mono", subsets: ["latin"], weight: ["400", "500", "600", "700"] });
const plexDeva = IBM_Plex_Sans_Devanagari({ variable: "--font-plex-deva", subsets: ["devanagari"], weight: ["400", "500", "600"] });

export const metadata: Metadata = {
  // No title here: signed-in screens name their own tab (components/breadcrumbs.tsx), and a second <title> would win over it.
  description: "Inventory & traceability for the moulding shop",
  // iPhones ignore the manifest's SVG icon when the app is added to the home screen.
  icons: { apple: "/apple-touch-icon.png" },
  appleWebApp: { capable: true, title: "IMS" },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" suppressHydrationWarning
      className={`${plexSans.variable} ${plexMono.variable} ${plexDeva.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col" suppressHydrationWarning>
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
