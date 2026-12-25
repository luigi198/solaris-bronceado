import type { TopicService } from "@/lib/blog/topicService";
import { logger } from "@/lib/logger";
import { jsonResponse, withApiToken, type GetToken } from "./tokenApi";

interface TopicApiDeps {
  getToken: GetToken;
  /** Resolved only after authorization: rejected requests never reach the database. */
  getTopics: () => Promise<TopicService>;
}

/** Read-only: returning a topic does not mark it as used. */
export function nextTopicResponse(request: Request, deps: TopicApiDeps): Promise<Response> {
  return withApiToken(request, "topics.next", deps.getToken, async () => {
    const topic = await (await deps.getTopics()).next();
    logger.info("blog.topics.api_next", { number: topic?.number ?? null });
    return jsonResponse({ topic });
  });
}
