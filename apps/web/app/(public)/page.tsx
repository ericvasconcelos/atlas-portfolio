import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getRequestPreferences, hasAuthenticatedSession } from "../../shared/i18n/request-preferences";
import { messagesByLocale } from "../../shared/i18n/config";
import { safeWorkspacePath } from "../../shared/routes/auth";
import { PreferencesProvider } from "../../workspace/preferences-provider";
import { PublicHome } from "../../workspace/public-home";

type HomePageProps = {
  searchParams: Promise<{ return_to?: string | string[] }>;
};

export async function generateMetadata(): Promise<Metadata> {
  const preferences = await getRequestPreferences();
  const messages = messagesByLocale[preferences.locale];
  const base = process.env.WEB_ORIGIN ? new URL(process.env.WEB_ORIGIN) : undefined;

  return {
    title: { absolute: messages.metadataTitle },
    description: messages.metadataDescription,
    alternates: base ? { canonical: new URL("/", base) } : undefined,
    openGraph: {
      title: messages.metadataTitle,
      description: messages.metadataDescription,
      type: "website",
      ...(base ? { url: new URL("/", base) } : {}),
    },
    twitter: { card: "summary_large_image", title: messages.metadataTitle, description: messages.metadataDescription },
  };
}

export default async function HomePage({ searchParams }: HomePageProps) {
  const [params, preferences, authenticated] = await Promise.all([
    searchParams,
    getRequestPreferences(),
    hasAuthenticatedSession(),
  ]);
  const returnTo = safeWorkspacePath(params.return_to) ?? "/portfolios";
  if (authenticated) redirect(returnTo);

  return (
    <PreferencesProvider
      initialLocale={preferences.locale}
      initialTheme={preferences.theme}
      initialHideValues={preferences.hideValues}
    >
      <PublicHome returnTo={returnTo} />
    </PreferencesProvider>
  );
}
