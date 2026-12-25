import type { Post } from "@/lib/contracts/blog";
import { logger } from "@/lib/logger";
import { createDraft, type DraftDeps } from "./draftCreation";
import { parseFrontMatter } from "./frontMatter";

/**
 * Imports an externally written article (Markdown with front matter + cover
 * image bytes) as a draft. Used by the `blog:draft` CLI so an AI-assisted
 * workflow can prepare posts for human review without touching the admin UI.
 */

export interface DraftArticle {
  /** Markdown with a front matter block (title, description, coverAlt, …). */
  markdown: string;
  cover: Buffer;
}

export async function importDraft(article: DraftArticle, deps: DraftDeps): Promise<Post> {
  const { fields, body } = parseFrontMatter(article.markdown);
  const post = await createDraft(
    {
      title: fields.title ?? "",
      slug: fields.slug,
      description: fields.description ?? "",
      seoTitle: fields.seoTitle,
      contentMarkdown: body,
      cover: { bytes: article.cover, alt: fields.coverAlt ?? "" },
    },
    deps,
  );
  logger.info("blog.draft.imported", { postId: post.id, slug: post.slug });
  return post;
}
