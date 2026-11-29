import { RequestListView, type RequestListParams } from "@/app/requests/page";

export const dynamic = "force-dynamic";

export default async function WorkspaceRequests({ params, searchParams }: { params: Promise<{ workspaceSlug: string }>; searchParams: Promise<RequestListParams> }) {
  const { workspaceSlug } = await params;
  return <RequestListView searchParams={searchParams} workspaceSlug={workspaceSlug} />;
}
