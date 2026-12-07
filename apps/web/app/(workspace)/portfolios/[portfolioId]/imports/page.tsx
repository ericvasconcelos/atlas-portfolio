import { ImportIndexScreen } from "../../../../../features/imports/index-screen";

export default async function ImportsPage({ params }: { params: Promise<{ portfolioId: string }> }) {
  const { portfolioId } = await params;
  return <ImportIndexScreen portfolioId={portfolioId} />;
}
