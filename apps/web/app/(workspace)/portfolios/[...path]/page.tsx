import { ActivityScreen } from "../../../../features/activity/screen";
import { ImportDetailScreen } from "../../../../features/imports/detail-screen";
import { ImportIndexScreen } from "../../../../features/imports/index-screen";
import { ReconciliationScreen } from "../../../../features/reconciliation/screen";
import { ReportScreen } from "../../../../features/reports/screen";
import { ReturnsScreen } from "../../../../features/returns/screen";
import { SimulationScreen } from "../../../../features/simulations/screen";

export default async function LegacyPortfolioPage({ params }: { params: Promise<{ path: string[] }> }) {
  const [portfolioId, section, detailId] = (await params).path;
  if (section === "activity") return <ActivityScreen portfolioId={portfolioId} />;
  if (section === "reconciliation") return <ReconciliationScreen portfolioId={portfolioId} />;
  if (section === "returns") return <ReturnsScreen portfolioId={portfolioId} />;
  if (section === "imports") {
    return detailId ? <ImportDetailScreen portfolioId={portfolioId} batchId={detailId} /> : <ImportIndexScreen portfolioId={portfolioId} />;
  }
  if (section === "simulation") return <SimulationScreen portfolioId={portfolioId} jobId={detailId} />;
  if (section === "reports") return <ReportScreen portfolioId={portfolioId} reportId={detailId} />;
  return null;
}
