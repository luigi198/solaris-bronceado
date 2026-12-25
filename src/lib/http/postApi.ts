import { z } from "zod";
import { createDraft, createDraftForTopic, type DraftDeps } from "@/lib/blog/draftCreation";
import type { PostService } from "@/lib/blog/postService";
import type { TopicService } from "@/lib/blog/topicService";
import type { PostStatus } from "@/lib/contracts/blog";
import { ValidationError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { toDraftView, toPostView } from "./postView";
import { jsonResponse, withApiToken, type GetToken } from "./tokenApi";

interface PostListDeps {
  getToken: GetToken;
  /** Resolved only after authorization and parsing. */
  getPosts: () => Promise<Pick<PostService, "listDrafts">>;
}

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
  imagePrompt: z.string().nullish(),
  imageAlt: z.string().nullish(),
  cover: z.strictObject({ base64: z.base64(), alt: z.string() }).nullish(),
  topicNumber: z.int().positive().nullish(),
});

const LISTABLE_STATUS: PostStatus = "draft";

type PostBody = z.infer<typeof bodySchema>;

function parseBody(raw: unknown): PostBody {
  const result = bodySchema.safeParse(raw);
  if (result.success) return result.data;
  const errors = result.error.issues.map((issue) => [issue.path.join(".") || "body", issue.message]);
  throw new ValidationError("Invalid body", Object.fromEntries(errors));
}

/** Lists drafts, the only status supported, so asking for another is an error rather than a surprise. */
export function listPostsResponse(request: Request, deps: PostListDeps): Promise<Response> {
  return withApiToken(request, "posts.list", deps.getToken, async () => {
    if (new URL(request.url).searchParams.get("status") !== LISTABLE_STATUS) {
      throw new ValidationError("Unsupported status", { status: `Usa ?status=${LISTABLE_STATUS}.` });
    }
    const drafts = await (await deps.getPosts()).listDrafts();
    logger.info("blog.posts.api_listed", { count: drafts.length });
    return jsonResponse({ posts: drafts.map(toDraftView) });
  });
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
