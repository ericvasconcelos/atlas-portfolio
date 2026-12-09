export function safeWorkspacePath(value: string | string[] | undefined): string | null {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return null;

  try {
    const destination = new URL(value, "http://atlas.local");
    if (destination.origin !== "http://atlas.local") return null;
    if (destination.pathname !== "/portfolios" && !destination.pathname.startsWith("/portfolios/")) return null;
    return `${destination.pathname}${destination.search}${destination.hash}`;
  } catch {
    return null;
  }
}
