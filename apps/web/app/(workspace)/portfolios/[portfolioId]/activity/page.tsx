import { ActivityScreen } from "../../../../../features/activity/screen";

export default async function ActivityPage({ params }: { params: Promise<{ portfolioId: string }> }) {
  const { portfolioId } = await params;
  return <ActivityScreen portfolioId={portfolioId} />;
}
