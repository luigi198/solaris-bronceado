import { z } from "zod";
import { createDraft, createDraftForTopic, type DraftDeps } from "@/lib/blog/draftCreation";
import type { TopicService } from "@/lib/blog/topicService";
import { ValidationError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { toPostView } from "./postView";
import { jsonResponse, withApiToken, type GetToken } from "./tokenApi";

interface PostApiDeps {
  getToken: GetToken;
  /** Resolved only after authorization and parsing. */
  getDraftDeps: () => Promise<DraftDeps & { topics: TopicService }>;
}

/** Shape only; lengths and SEO rules belong to the domain. Unknown fields are rejected. */
const bodySchema = z.strictObject({
  title: z.string(),
  description: z.string(),
  contentMarkdown: z.string(),
  slug: z.string().nullish(),
  seoTitle: z.string().nullish(),
  cover: z.strictObject({ base64: z.base64(), alt: z.string() }).nullish(),
  topicNumber: z.int().positive().nullish(),
});

type PostBody = z.infer<typeof bodySchema>;

function parseBody(raw: unknown): PostBody {
  const result = bodySchema.safeParse(raw);
  if (result.success) return result.data;
  const errors = result.error.issues.map((issue) => [issue.path.join(".") || "body", issue.message]);
  throw new ValidationError("Invalid body", Object.fromEntries(errors));
}

/** Always creates a draft; publishing is a separate step (/admin or the cover endpoint). */
export function createPostResponse(request: Request, deps: PostApiDeps): Promise<Response> {
  return withApiToken(request, "posts.create", deps.getToken, async () => {
    let raw: unknown;
    try {
      raw = await request.json();
    } catch {
      return jsonResponse({ error: "Body must be valid JSON" }, 400);
    }
    const { cover, topicNumber, ...content } = parseBody(raw);
    const draft = { ...content, cover: cover ? { bytes: Buffer.from(cover.base64, "base64"), alt: cover.alt } : null };
    const draftDeps = await deps.getDraftDeps();
    const post = topicNumber
      ? await createDraftForTopic(draft, topicNumber, draftDeps)
      : await createDraft(draft, draftDeps);
    logger.info("blog.posts.api_created", { postId: post.id, topicNumber: topicNumber ?? null, hasCover: cover != null });
    return jsonResponse({ post: toPostView(post) }, 201);
  });
}
