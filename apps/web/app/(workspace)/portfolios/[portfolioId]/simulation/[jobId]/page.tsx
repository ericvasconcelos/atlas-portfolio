import { SimulationScreen } from "../../../../../../features/simulations/screen";

export default async function SimulationDetailPage({ params }: { params: Promise<{ portfolioId: string; jobId: string }> }) {
  const { portfolioId, jobId } = await params;
  return <SimulationScreen portfolioId={portfolioId} jobId={jobId} />;
}
