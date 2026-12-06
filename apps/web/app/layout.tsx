import "./style.css";
import { messages } from "./i18n/config";
import { getLocale } from "./i18n/server";

export async function generateMetadata() {
  const locale = await getLocale();
  return { title: "Atlas Portfolio", description: messages[locale].metadataDescription };
}

export default async function Layout({ children }: { children: React.ReactNode }) {
  const locale = await getLocale();
  return <html lang={locale}><body>{children}</body></html>;
}

