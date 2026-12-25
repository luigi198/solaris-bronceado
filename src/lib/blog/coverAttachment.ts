import type { Post } from "@/lib/contracts/blog";
import { ValidationError } from "@/lib/errors";
import { withUploadedCover, type CoverImages } from "./coverUpload";
import type { PostService } from "./postService";
import { validatePost, type PostInput, type SaveIntent } from "./validation";

export interface CoverDeps {
  posts: Pick<PostService, "getById" | "update">;
  images: CoverImages;
  imageBaseUrl: string | null;
}

export interface CoverRequest {
  bytes: Buffer;
  /** Defaults to the alt saved with the draft, then to the post's title. */
  alt: string | null;
  publish: boolean;
}

function toInput(post: Post): PostInput {
  const { title, slug, description, seoTitle, contentMarkdown, coverImage } = post;
  return { title, slug, description, seoTitle, contentMarkdown, coverImage };
}

/** Checked before uploading, with a stand-in for the cover, so a rejected request leaves no orphan image. */
function assertSavable(input: PostInput, alt: string, intent: SaveIntent, imageBaseUrl: string | null): void {
  const coverImage = { url: `${imageBaseUrl}/pending`, alt, width: 1, height: 1 };
  const errors = validatePost({ ...input, coverImage }, intent, imageBaseUrl);
  if (Object.keys(errors).length > 0) throw new ValidationError("Post cannot be saved with this cover", errors);
}

/** Sets a post's cover, optionally publishing it. All or nothing: if it cannot publish, the cover is not saved. */
export async function attachCover(id: string, request: CoverRequest, deps: CoverDeps): Promise<Post> {
  const post = await deps.posts.getById(id);
  const input = toInput(post);
  const alt = request.alt?.trim() || post.imageAlt || post.title;
  const intent: SaveIntent = request.publish || post.status === "published" ? "publish" : "draft";
  assertSavable(input, alt, intent, deps.imageBaseUrl);
  return withUploadedCover(deps.images, { bytes: request.bytes, alt }, (coverImage) =>
    deps.posts.update(id, { ...input, coverImage }, intent),
  );
}
