import { ReportScreen } from "../../../../../../features/reports/screen";

export default async function ReportsDetailPage({ params }: { params: Promise<{ portfolioId: string; reportId: string }> }) {
  const { portfolioId, reportId } = await params;
  return <ReportScreen portfolioId={portfolioId} reportId={reportId} />;
}
