import { ImportDetailScreen } from "../../../../../../features/imports/detail-screen";

export default async function ImportsDetailPage({ params }: { params: Promise<{ portfolioId: string; batchId: string }> }) {
  const { portfolioId, batchId } = await params;
  return <ImportDetailScreen portfolioId={portfolioId} batchId={batchId} />;
}
