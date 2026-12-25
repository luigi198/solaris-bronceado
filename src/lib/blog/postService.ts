import type { Clock } from "@/lib/contracts/auth";
import type { DraftSummary, ImageBrief, Post, PostImage, PostRepository, PostSummary } from "@/lib/contracts/blog";
import type { ImageRemover } from "@/lib/contracts/images";
import { ConflictError, ValidationError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { postChanged, postNotFound, slugTaken, withSlugConflictMapped } from "./postErrors";
import { postImageUrls, unreferencedImages } from "./postImages";
import { POSTS_PER_PAGE } from "./rules";
import { validateImageBrief, validatePost, type PostInput, type SaveIntent } from "./validation";

export type PublishedLookup =
  | { kind: "post"; post: Post }
  | { kind: "redirect"; slug: string }
  | { kind: "missing" };

export interface PublishedListing {
  posts: PostSummary[];
  page: number;
  totalPages: number;
}

const NO_IMAGE_BRIEF: ImageBrief = { imagePrompt: null, imageAlt: null };
/** Tries to save a cover while someone else keeps editing the same post. */
const MAX_COVER_ATTEMPTS = 3;

export class PostService {
  constructor(
    private readonly repo: PostRepository,
    private readonly clock: Clock,
    private readonly imageBaseUrl: string | null,
    private readonly images: ImageRemover,
  ) {}

  async create(input: PostInput, intent: SaveIntent, brief: ImageBrief = NO_IMAGE_BRIEF): Promise<Post> {
    this.assertValid(input, intent, brief);
    await this.assertSlugFree(input.slug);
    const now = new Date(this.clock());
    const post = await withSlugConflictMapped(() =>
      this.repo.insert({
        ...input,
        ...brief,
        previousSlugs: [],
        status: intent === "publish" ? "published" : "draft",
        publishedAt: intent === "publish" ? now : null,
        createdAt: now,
        updatedAt: now,
      }),
    );
    logger.info("blog.post.created", { postId: post.id, status: post.status });
    return post;
  }

  /**
   * Replaces the whole post, so `version` (the `updatedAt` the caller read) must
   * still be current: a stale editor would undo whatever was saved since.
   * Throws ConflictError otherwise.
   */
  async update(id: string, input: PostInput, intent: SaveIntent, version: Date): Promise<Post> {
    const existing = await this.getVersion(id, version);
    // A published post stays published on save, so it must always meet publish rules.
    this.assertValid(input, existing.status === "published" ? "publish" : intent);
    if (input.slug !== existing.slug) await this.assertSlugFree(input.slug, id);

    const now = new Date(this.clock());
    // Keep old slugs (once published) so their URLs 301 to the new one.
    const previousSlugs =
      input.slug !== existing.slug && existing.publishedAt
        ? [...new Set([...existing.previousSlugs, existing.slug])].filter((s) => s !== input.slug)
        : existing.previousSlugs.filter((s) => s !== input.slug);

    const updated = await withSlugConflictMapped(() =>
      this.repo.updateIfUnchanged(id, version, {
        ...input,
        previousSlugs,
        status: intent === "publish" ? "published" : existing.status,
        publishedAt: intent === "publish" ? (existing.publishedAt ?? now) : existing.publishedAt,
        updatedAt: now,
      }),
    );
    if (!updated) throw postChanged(id);
    logger.info("blog.post.updated", { postId: id, status: updated.status, slugChanged: input.slug !== existing.slug });
    return updated;
  }

  /** Throws unless the post could be saved with this cover: publish rules apply if it is, or would be, public. */
  assertCoverAllowed(post: Post, coverImage: PostImage, publish: boolean): void {
    this.assertValid({ ...post, coverImage }, publish || post.status === "published" ? "publish" : "draft");
  }

  /**
   * Changes only the cover (and, with `publish`, the status), so edits made
   * while the image was uploading survive. Each attempt checks and writes the
   * same version of the post.
   */
  async setCover(id: string, coverImage: PostImage, publish: boolean): Promise<Post> {
    for (let attempt = 0; attempt < MAX_COVER_ATTEMPTS; attempt++) {
      const post = await this.getById(id);
      this.assertCoverAllowed(post, coverImage, publish);
      const now = new Date(this.clock());
      const publication = publish ? { status: "published" as const, publishedAt: post.publishedAt ?? now } : {};
      const updated = await this.repo.updateIfUnchanged(id, post.updatedAt, { coverImage, updatedAt: now, ...publication });
      if (updated) {
        logger.info("blog.post.cover_set", { postId: id, status: updated.status });
        return updated;
      }
    }
    throw new ConflictError("El artículo cambió mientras se guardaba la portada. Intenta de nuevo.", "coverImage");
  }

  /** Checks `version` like `update`, since the caller goes on editing the version returned here. */
  async unpublish(id: string, version: Date): Promise<Post> {
    await this.getVersion(id, version);
    const updated = await this.repo.updateIfUnchanged(id, version, { status: "draft", updatedAt: new Date(this.clock()) });
    if (!updated) throw postChanged(id);
    logger.info("blog.post.unpublished", { postId: id });
    return updated;
  }

  /**
   * Deletes the post, then its images that no other post (draft or published)
   * still uses. Image cleanup is best effort: the post is already gone, so a
   * storage failure is logged with the keys to retry rather than surfaced.
   */
  async delete(id: string): Promise<void> {
    const post = await this.getById(id);
    if (!(await this.repo.delete(id))) throw postNotFound(id);
    logger.info("blog.post.deleted", { postId: id });

    const candidates = postImageUrls(post, this.imageBaseUrl);
    if (candidates.length === 0) return;
    try {
      const others = await this.repo.findReferencingImages(candidates);
      const orphans = unreferencedImages(candidates, others, this.imageBaseUrl);
      await this.images.removeImages(orphans);
      logger.info("blog.post.images_cleaned", { postId: id, deleted: orphans.length, kept: candidates.length - orphans.length });
    } catch (err) {
      logger.error("blog.post.image_cleanup_failed", { postId: id, urls: candidates, err });
    }
  }

  async getById(id: string): Promise<Post> {
    const post = await this.repo.findById(id);
    if (!post) throw postNotFound(id);
    return post;
  }

  listForAdmin(): Promise<PostSummary[]> {
    return this.repo.listAll();
  }

  listDrafts(): Promise<DraftSummary[]> {
    return this.repo.listDrafts();
  }

  /** Public lookup: current slug, an old slug (redirect), or nothing. Drafts are invisible. */
  async findPublished(slug: string): Promise<PublishedLookup> {
    const post = await this.repo.findBySlug(slug);
    if (post) return post.status === "published" ? { kind: "post", post } : { kind: "missing" };
    const renamed = await this.repo.findByPreviousSlug(slug);
    if (renamed?.status === "published") return { kind: "redirect", slug: renamed.slug };
    return { kind: "missing" };
  }

  /** `page` is 1-based. Returns an empty listing for out-of-range pages. */
  async listPublished(page: number): Promise<PublishedListing> {
    const offset = (page - 1) * POSTS_PER_PAGE;
    const { posts, total } = await this.repo.listPublished(offset, POSTS_PER_PAGE);
    return { posts, page, totalPages: Math.max(1, Math.ceil(total / POSTS_PER_PAGE)) };
  }

  listRecentPublished(limit: number): Promise<PostSummary[]> {
    return this.repo.listRecentPublished(limit);
  }

  listPublishedSlugs(): Promise<Array<Pick<Post, "slug" | "updatedAt">>> {
    return this.repo.listPublishedSlugs();
  }

  private async getVersion(id: string, version: Date): Promise<Post> {
    const post = await this.getById(id);
    if (post.updatedAt.getTime() !== version.getTime()) throw postChanged(id);
    return post;
  }

  private assertValid(input: PostInput, intent: SaveIntent, brief: ImageBrief = NO_IMAGE_BRIEF): void {
    const errors = { ...validatePost(input, intent, this.imageBaseUrl), ...validateImageBrief(brief) };
    if (Object.keys(errors).length > 0) throw new ValidationError("Invalid post", errors);
  }

  private async assertSlugFree(slug: string, excludeId?: string): Promise<void> {
    if (await this.repo.isSlugTaken(slug, excludeId)) {
      throw slugTaken();
    }
  }
}
