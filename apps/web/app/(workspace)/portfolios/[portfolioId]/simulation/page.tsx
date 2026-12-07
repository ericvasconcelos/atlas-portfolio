import { SimulationScreen } from "../../../../../features/simulations/screen";

export default async function SimulationPage({ params }: { params: Promise<{ portfolioId: string }> }) {
  const { portfolioId } = await params;
  return <SimulationScreen portfolioId={portfolioId} />;
}
