export function portfolioPath(portfolioId: string, section = "") {
  return `/portfolios/${encodeURIComponent(portfolioId)}${section ? `/${section}` : ""}`;
}
