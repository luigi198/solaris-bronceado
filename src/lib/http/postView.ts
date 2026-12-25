import { SITE_URL } from "@/lib/constants";
import type { Post } from "@/lib/contracts/blog";

/** What the blog API returns about a post. `url` is null until it is public. */
export function toPostView({ id, slug, status }: Post) {
  return {
    id,
    slug,
    status,
    adminUrl: `${SITE_URL}/admin/posts/${id}`,
    url: status === "published" ? `${SITE_URL}/blog/${slug}` : null,
  };
}
