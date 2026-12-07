import { PortfolioOverview } from "../../../../features/portfolios/overview";

export default async function PortfolioOverviewPage({ params }: { params: Promise<{ portfolioId: string }> }) {
  const { portfolioId } = await params;
  return <PortfolioOverview portfolioId={portfolioId} />;
}
