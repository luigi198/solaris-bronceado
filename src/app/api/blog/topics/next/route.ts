import { nextTopicResponse } from "@/lib/http/topicApi";
import { getTopicService } from "@/lib/server/container";
import { getBlogApiEnv } from "@/lib/server/env";

/** GET /api/blog/topics/next — the next unused blog topic. Needs `Authorization: Bearer <BLOG_API_TOKEN>`. */
export function GET(request: Request): Promise<Response> {
  return nextTopicResponse(request, {
    getToken: () => getBlogApiEnv().BLOG_API_TOKEN,
    getTopics: getTopicService,
  });
}
