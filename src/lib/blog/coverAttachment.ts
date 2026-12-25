import type { Post, PostImage } from "@/lib/contracts/blog";
import { ConfigError } from "@/lib/errors";
import { withUploadedCover, type CoverImages } from "./coverUpload";
import type { PostService } from "./postService";

export interface CoverDeps {
  posts: Pick<PostService, "getById" | "setCover" | "assertCoverAllowed">;
  images: CoverImages;
  imageBaseUrl: string | null;
}

export interface CoverRequest {
  bytes: Buffer;
  /** Defaults to the alt saved with the draft, then to the post's title. */
  alt: string | null;
  publish: boolean;
}

/** Stands in for the cover while checking a request, so a rejected one leaves no orphan image. */
function pendingCover(imageBaseUrl: string, alt: string): PostImage {
  return { url: `${imageBaseUrl}/pending`, alt, width: 1, height: 1 };
}

/** Sets a post's cover, optionally publishing it. All or nothing: if it cannot publish, the cover is not saved. */
export async function attachCover(id: string, request: CoverRequest, deps: CoverDeps): Promise<Post> {
  if (!deps.imageBaseUrl) throw new ConfigError("NEXT_PUBLIC_IMAGE_BASE_URL is not configured");
  const post = await deps.posts.getById(id);
  const alt = request.alt?.trim() || post.imageAlt || post.title;
  deps.posts.assertCoverAllowed(post, pendingCover(deps.imageBaseUrl, alt), request.publish);
  return withUploadedCover(deps.images, { bytes: request.bytes, alt }, (cover) =>
    deps.posts.setCover(id, cover, request.publish),
  );
}
