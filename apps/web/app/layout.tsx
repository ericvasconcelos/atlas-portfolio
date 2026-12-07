import "./style.css";
import type { Metadata } from "next";
import { messages } from "./i18n/config";

export const metadata: Metadata = {
  title: "Atlas Portfolio",
  description: messages.metadataDescription,
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en-US"><body>{children}</body></html>;
}

