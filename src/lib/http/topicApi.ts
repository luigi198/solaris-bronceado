import type { TopicService } from "@/lib/blog/topicService";
import { logger } from "@/lib/logger";
import { jsonResponse, withApiToken, type GetToken } from "./tokenApi";

/** Lets callers tell an empty topic plan from any other 404. */
const NO_TOPICS_LEFT = {
  code: "NO_TOPICS_LEFT",
  error: "No quedan temas sin usar en el plan del blog. Agrega temas nuevos para seguir creando artículos.",
} as const;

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
    return topic ? jsonResponse({ topic }) : jsonResponse(NO_TOPICS_LEFT, 404);
  });
}
