import { revalidatePath } from "next/cache";

/**
 * Every public URL that can show post data. Invalidated lazily on next visit.
 * Dynamic routes must be addressed by their file path *including* the route
 * group: Next's cache tags are "/(site)/blog/[slug]/page", so "/blog/[slug]"
 * would silently match nothing.
 */
export function revalidateBlog(): void {
  revalidatePath("/blog");
  revalidatePath("/(site)/blog/[slug]", "page");
  revalidatePath("/(site)/blog/pagina/[page]", "page");
  revalidatePath("/blog/sitemap.xml");
}
