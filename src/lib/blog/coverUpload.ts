import type { PostImage } from "@/lib/contracts/blog";
import { logger } from "@/lib/logger";

/** The parts of ImageService that saving a cover needs. */
export interface CoverImages {
  upload(bytes: Buffer): Promise<{ url: string; width: number; height: number }>;
  removeImages(urls: readonly string[]): Promise<void>;
}

/** Uploads a cover and runs `save` with it; the upload is rolled back if saving fails. */
export async function withUploadedCover<T>(
  images: CoverImages,
  { bytes, alt }: { bytes: Buffer; alt: string },
  save: (cover: PostImage) => Promise<T>,
): Promise<T> {
  const cover = await images.upload(bytes);
  try {
    return await save({ ...cover, alt });
  } catch (err) {
    // A cleanup failure must not mask the real error.
    await images.removeImages([cover.url]).catch((cleanupErr: unknown) => {
      logger.error("blog.cover.cleanup_failed", { url: cover.url, err: cleanupErr });
    });
    throw err;
  }
}
