import { createPostResponse, listPostsResponse } from "@/lib/http/postApi";
import { getDraftDeps, getPostService } from "@/lib/server/container";
import { getBlogApiEnv } from "@/lib/server/env";

/** GET /api/blog/posts?status=draft — drafts and their image briefs, newest first. Same token as POST. */
export function GET(request: Request): Promise<Response> {
  return listPostsResponse(request, { getToken: () => getBlogApiEnv().BLOG_API_TOKEN, getPosts: getPostService });
}

/** POST /api/blog/posts — saves a post as a draft. Needs `Authorization: Bearer <BLOG_API_TOKEN>`. */
export function POST(request: Request): Promise<Response> {
  return createPostResponse(request, { getToken: () => getBlogApiEnv().BLOG_API_TOKEN, getDraftDeps });
}
