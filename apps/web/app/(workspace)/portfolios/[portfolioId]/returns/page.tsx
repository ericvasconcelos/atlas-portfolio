import { ReturnsScreen } from "../../../../../features/returns/screen";

export default async function ReturnsPage({ params }: { params: Promise<{ portfolioId: string }> }) {
  const { portfolioId } = await params;
  return <ReturnsScreen portfolioId={portfolioId} />;
}
