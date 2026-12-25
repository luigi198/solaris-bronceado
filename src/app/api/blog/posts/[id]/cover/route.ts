import { attachCoverResponse } from "@/lib/http/coverApi";
import { revalidateBlog } from "@/lib/http/revalidateBlog";
import { getDraftDeps } from "@/lib/server/container";
import { getBlogApiEnv } from "@/lib/server/env";

/** POST /api/blog/posts/{id}/cover — sets the cover, and publishes when `publish` is true. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  return attachCoverResponse(request, (await params).id, {
    getToken: () => getBlogApiEnv().BLOG_API_TOKEN,
    getCoverDeps: getDraftDeps,
    revalidateBlog,
  });
}
