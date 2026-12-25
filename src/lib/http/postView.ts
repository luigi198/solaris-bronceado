import { SITE_URL } from "@/lib/constants";
import type { DraftSummary, Post } from "@/lib/contracts/blog";

const adminUrl = (id: string) => `${SITE_URL}/admin/posts/${id}`;

/** What the blog API returns about a post. `url` is null until it is public. */
export function toPostView({ id, slug, status }: Post) {
  return {
    id,
    slug,
    status,
    adminUrl: adminUrl(id),
    url: status === "published" ? `${SITE_URL}/blog/${slug}` : null,
  };
}

/** A draft as listed for whoever makes its cover. */
export function toDraftView({ id, title, imagePrompt, imageAlt, createdAt }: DraftSummary) {
  return { id, title, imagePrompt, imageAlt, adminUrl: adminUrl(id), createdAt };
}
