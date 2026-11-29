import { TicketListView, type TicketParams } from "@/app/tickets/page";

export const dynamic = "force-dynamic";

export default async function WorkspaceTickets({ params, searchParams }: { params: Promise<{ workspaceSlug: string }>; searchParams: Promise<TicketParams> }) {
  const { workspaceSlug } = await params;
  return <TicketListView searchParams={searchParams} workspaceSlug={workspaceSlug} />;
}
