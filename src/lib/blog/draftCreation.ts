import type { ImageBrief, Post } from "@/lib/contracts/blog";
import { ValidationError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { withUploadedCover, type CoverImages } from "./coverUpload";
import { POST_RULES } from "./rules";
import { slugify } from "./slug";
import type { TopicService } from "./topicService";
import { validateImageBrief, validatePost, type PostInput, type SaveIntent } from "./validation";

/** An article written outside the admin UI, to be saved for human review. */
export interface DraftContent {
  title: string;
  /** Derived from the title when missing. */
  slug?: string | null;
  description: string;
  seoTitle?: string | null;
  contentMarkdown: string;
  /** For whoever makes the cover later. */
  imagePrompt?: string | null;
  imageAlt?: string | null;
  /** Can be added later in /admin; publishing requires it. */
  cover?: { bytes: Buffer; alt: string } | null;
}

/** The parts of PostService this use case needs. */
export interface DraftPosts {
  create(input: PostInput, intent: SaveIntent, brief: ImageBrief): Promise<Post>;
}

export interface DraftDeps {
  posts: DraftPosts;
  images: CoverImages;
  imageBaseUrl: string | null;
}

/** Field errors that exist only because the cover is not uploaded yet. */
const COVER_PENDING_FIELDS: ReadonlySet<string> = new Set(["coverImage"]);

function toInput(draft: DraftContent): PostInput {
  const title = draft.title.trim();
  return {
    title,
    slug: slugify(draft.slug?.trim() || title),
    description: draft.description.trim(),
    seoTitle: draft.seoTitle?.trim() || null,
    contentMarkdown: draft.contentMarkdown.trim(),
    coverImage: null,
  };
}

function toBrief(draft: DraftContent): ImageBrief {
  return { imagePrompt: draft.imagePrompt?.trim() || null, imageAlt: draft.imageAlt?.trim() || null };
}

/**
 * Generated drafts must already meet the publish rules (cover aside), so review
 * is about content, not fixing SEO fields. Checked before uploading so a bad
 * article never leaves an orphan image in the bucket.
 */
function assertPublishReady(
  input: PostInput,
  brief: ImageBrief,
  coverAlt: string | undefined,
  imageBaseUrl: string | null,
): void {
  const errors: Record<string, string> = { ...validateImageBrief(brief) };
  for (const [field, message] of Object.entries(validatePost(input, "publish", imageBaseUrl))) {
    if (!COVER_PENDING_FIELDS.has(field)) errors[field] = message;
  }
  const { min, max } = POST_RULES.imageAlt;
  if (coverAlt !== undefined && (coverAlt.length < min || coverAlt.length > max)) {
    errors.coverAlt = `El texto alternativo debe tener entre ${min} y ${max} caracteres.`;
  }
  if (Object.keys(errors).length > 0) throw new ValidationError("Article not publish-ready", errors);
}

/** Normalizes and checks the article; throws ValidationError before anything is stored. */
function prepareDraft(draft: DraftContent, imageBaseUrl: string | null) {
  const input = toInput(draft);
  const brief = toBrief(draft);
  const alt = draft.cover?.alt.trim();
  assertPublishReady(input, brief, alt, imageBaseUrl);
  return { input, brief, alt };
}

export async function createDraft(draft: DraftContent, deps: DraftDeps): Promise<Post> {
  const { input, brief, alt } = prepareDraft(draft, deps.imageBaseUrl);
  if (!draft.cover || alt === undefined) return deps.posts.create(input, "draft", brief);

  return withUploadedCover(deps.images, { bytes: draft.cover.bytes, alt }, (coverImage) =>
    deps.posts.create({ ...input, coverImage }, "draft", brief),
  );
}

/**
 * Creates the draft for a planned topic. The topic is claimed first, so two
 * concurrent requests cannot both write it, and released if creation fails.
 */
export async function createDraftForTopic(
  draft: DraftContent,
  topicNumber: number,
  deps: DraftDeps & { topics: Pick<TopicService, "markUsed" | "release"> },
): Promise<Post> {
  const { input } = prepareDraft(draft, deps.imageBaseUrl);
  await deps.topics.markUsed(topicNumber, input.slug);
  try {
    return await createDraft(draft, deps);
  } catch (err) {
    await deps.topics.release(topicNumber).catch((releaseErr: unknown) => {
      logger.error("blog.draft.topic_release_failed", { topicNumber, err: releaseErr });
    });
    throw err;
  }
}
