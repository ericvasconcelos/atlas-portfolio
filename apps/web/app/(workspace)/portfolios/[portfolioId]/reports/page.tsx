import { ReportScreen } from "../../../../../features/reports/screen";

export default async function ReportsPage({ params }: { params: Promise<{ portfolioId: string }> }) {
  const { portfolioId } = await params;
  return <ReportScreen portfolioId={portfolioId} />;
}
