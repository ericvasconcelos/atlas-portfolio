import "./style.css";
import { messages } from "./i18n/config";

export function generateMetadata() {
  return { title: "Atlas Portfolio", description: messages.metadataDescription };
}

export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en-US"><body>{children}</body></html>;
}

