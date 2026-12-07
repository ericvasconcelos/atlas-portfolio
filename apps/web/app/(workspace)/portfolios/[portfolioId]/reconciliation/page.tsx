import { ReconciliationScreen } from "../../../../../features/reconciliation/screen";

export default async function ReconciliationPage({ params }: { params: Promise<{ portfolioId: string }> }) {
  const { portfolioId } = await params;
  return <ReconciliationScreen portfolioId={portfolioId} />;
}
