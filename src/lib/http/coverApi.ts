import { attachCover, type CoverDeps, type CoverRequest } from "@/lib/blog/coverAttachment";
import { ValidationError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { REPEATED_FIELD, UNKNOWN_FIELD, withRequestFieldNames } from "./fieldErrors";
import { toPostView } from "./postView";
import { jsonResponse, withApiToken, type GetToken } from "./tokenApi";

interface CoverApiDeps {
  getToken: GetToken;
  /** Resolved only after authorization and parsing. */
  getCoverDeps: () => Promise<CoverDeps>;
  /** Refreshes the cached public pages. */
  revalidateBlog: () => void;
}

const FORM_FIELDS: ReadonlySet<string> = new Set(["image", "alt", "publish"]);

/** Domain field → form field. */
const FIELD_NAMES: ReadonlyMap<string, string> = new Map([
  ["file", "image"],
  ["coverImage", "image"],
  ["coverAlt", "alt"],
]);

const PUBLISH_VALUES: ReadonlyMap<FormDataEntryValue | null, boolean> = new Map([
  [null, false],
  ["false", false],
  ["true", true],
]);

async function parseForm(form: FormData): Promise<CoverRequest> {
  const image = form.get("image");
  const alt = form.get("alt");
  const publish = PUBLISH_VALUES.get(form.get("publish"));
  const errors = new Map<string, string>();
  // A typo like "Publish", or two values for "publish", must not be silently ignored.
  for (const field of new Set(form.keys())) {
    if (!FORM_FIELDS.has(field)) errors.set(field, UNKNOWN_FIELD);
    else if (form.getAll(field).length > 1) errors.set(field, REPEATED_FIELD);
  }
  if (!(image instanceof File)) errors.set("image", "Envía la imagen como archivo en el campo image.");
  if (alt !== null && typeof alt !== "string") errors.set("alt", "alt debe ser texto.");
  if (publish === undefined) errors.set("publish", "publish debe ser true o false.");
  if (!(image instanceof File) || alt instanceof File || publish === undefined || errors.size > 0) {
    throw new ValidationError("Invalid form", Object.fromEntries(errors));
  }
  return { bytes: Buffer.from(await image.arrayBuffer()), alt, publish };
}

export function attachCoverResponse(request: Request, id: string, deps: CoverApiDeps): Promise<Response> {
  return withApiToken(request, "posts.cover", deps.getToken, async () => {
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return jsonResponse({ error: "El cuerpo debe ser multipart/form-data" }, 400);
    }
    const cover = await parseForm(form);
    const coverDeps = await deps.getCoverDeps();
    const post = await withRequestFieldNames(FIELD_NAMES, () => attachCover(id, cover, coverDeps));
    if (post.status === "published") deps.revalidateBlog();
    logger.info("blog.posts.api_cover_set", { postId: post.id, status: post.status });
    return jsonResponse({ post: toPostView(post) });
  });
}
