import type { Metadata } from "next";
import { Rubik } from "next/font/google";

const rubik = Rubik({ subsets: ["latin"], weight: ["400", "500", "600", "700", "800"] });

export const metadata: Metadata = {
  title: "Directo · MateoZ",
  robots: { index: false, follow: false, nocache: true },
};

// Página suelta (sin el menú del panel): es lo único que ve un mod.
export default function DirectoLayout({ children }: { children: React.ReactNode }) {
  return <div className={`${rubik.className} min-h-screen bg-[#090c13] text-[#e9edf5]`}>{children}</div>;
}
