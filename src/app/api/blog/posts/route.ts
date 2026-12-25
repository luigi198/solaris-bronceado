import { createPostResponse } from "@/lib/http/postApi";
import { getDraftDeps } from "@/lib/server/container";
import { getBlogApiEnv } from "@/lib/server/env";

/** POST /api/blog/posts — saves a post as a draft. Needs `Authorization: Bearer <BLOG_API_TOKEN>`. */
export function POST(request: Request): Promise<Response> {
  return createPostResponse(request, { getToken: () => getBlogApiEnv().BLOG_API_TOKEN, getDraftDeps });
}
