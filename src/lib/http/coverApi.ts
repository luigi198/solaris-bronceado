import { attachCover, type CoverDeps, type CoverRequest } from "@/lib/blog/coverAttachment";
import { ValidationError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { toPostView } from "./postView";
import { jsonResponse, withApiToken, type GetToken } from "./tokenApi";

interface CoverApiDeps {
  getToken: GetToken;
  /** Resolved only after authorization and parsing. */
  getCoverDeps: () => Promise<CoverDeps>;
  /** Refreshes the cached public pages. */
  revalidateBlog: () => void;
}

const PUBLISH_VALUES: ReadonlyMap<FormDataEntryValue | null, boolean> = new Map([
  [null, false],
  ["false", false],
  ["true", true],
]);

async function parseForm(form: FormData): Promise<CoverRequest> {
  const image = form.get("image");
  const alt = form.get("alt");
  const publish = PUBLISH_VALUES.get(form.get("publish"));
  const errors: Record<string, string> = {};
  if (!(image instanceof File)) errors.image = "Envía la imagen como archivo en el campo image.";
  if (alt !== null && typeof alt !== "string") errors.alt = "alt debe ser texto.";
  if (publish === undefined) errors.publish = "publish debe ser true o false.";
  if (!(image instanceof File) || alt instanceof File || publish === undefined) {
    throw new ValidationError("Invalid form", errors);
  }
  return { bytes: Buffer.from(await image.arrayBuffer()), alt, publish };
}

export function attachCoverResponse(request: Request, id: string, deps: CoverApiDeps): Promise<Response> {
  return withApiToken(request, "posts.cover", deps.getToken, async () => {
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return jsonResponse({ error: "Body must be multipart/form-data" }, 400);
    }
    const post = await attachCover(id, await parseForm(form), await deps.getCoverDeps());
    if (post.status === "published") deps.revalidateBlog();
    logger.info("blog.posts.api_cover_set", { postId: post.id, status: post.status });
    return jsonResponse({ post: toPostView(post) });
  });
}
