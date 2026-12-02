import type { ReactNode } from "react";

export const metadata = {
  title: "Inaply Cloud CMS",
  description: "Hospitality TV Casting, Welcome Screen & Digital Signage CMS",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
