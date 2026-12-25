import sharp from "sharp";
import { beforeEach, describe, expect, it } from "vitest";
import { MemoryStorage } from "../../../test/memoryStorage";
import { fakeClock, setupTestDb } from "../../../test/mongo";
import { PostService } from "@/lib/blog/postService";
import { ImageService } from "@/lib/images/imageService";
import { MongoPostRepository } from "@/lib/storage/mongo/postRepository";
import { attachCoverResponse } from "./coverApi";

type FormFields = Record<string, string | Blob>;

const getDb = setupTestDb();
const TOKEN = "t".repeat(43);
const IMAGE_BASE = "https://img.example.com";
const UNKNOWN_ID = "0".repeat(24);
const TITLE = "Cómo preparar tu piel para la playa";

describe("attachCoverResponse", () => {
  let storage: MemoryStorage;
  let posts: PostService;
  let image: Blob;
  let revalidations: number;

  const createDraft = (description = "D".repeat(140)) =>
    posts.create(
      { title: TITLE, slug: "piel-lista", description, seoTitle: null, contentMarkdown: "Hidrata tu piel. ".repeat(40), coverImage: null },
      "draft",
    );

  const send = (id: string, fields: FormFields, authorization = `Bearer ${TOKEN}`) => {
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) form.set(key, value);
    return sendBody(id, form, authorization);
  };

  const sendBody = (id: string, body: FormData | string, authorization = `Bearer ${TOKEN}`) =>
    attachCoverResponse(new Request("https://example.com/", { method: "POST", headers: { authorization }, body }), id, {
      getToken: () => TOKEN,
      getCoverDeps: async () => ({ posts, images: new ImageService(storage, IMAGE_BASE), imageBaseUrl: IMAGE_BASE }),
      revalidateBlog: () => {
        revalidations += 1;
      },
    });

  beforeEach(async () => {
    revalidations = 0;
    storage = new MemoryStorage(IMAGE_BASE);
    posts = new PostService(new MongoPostRepository(getDb()), fakeClock().now, IMAGE_BASE, new ImageService(storage, IMAGE_BASE));
    const png = await sharp({ create: { width: 160, height: 90, channels: 3, background: "#f5a520" } }).png().toBuffer();
    image = new Blob([new Uint8Array(png)], { type: "image/png" });
  });

  it("adds the cover and leaves the post in draft by default", async () => {
    const { id } = await createDraft();
    const draftFields: FormFields[] = [{ image }, { image, publish: "false" }];
    for (const fields of draftFields) {
      const res = await send(id, fields);
      expect(res.status).toBe(200);
      expect((await res.json()).post).toMatchObject({ id, status: "draft", url: null });
    }
    expect(await posts.getById(id)).toMatchObject({ status: "draft", coverImage: { alt: TITLE, width: 160, height: 90 } });
    expect(revalidations).toBe(0);
  });

  it("prefers the alt text saved with the draft over the title", async () => {
    const { id } = await posts.create(
      { title: TITLE, slug: "piel-lista", description: "", seoTitle: null, contentMarkdown: "", coverImage: null },
      "draft",
      { imagePrompt: null, imageAlt: "Manos aplicando crema" },
    );
    await send(id, { image });
    expect((await posts.getById(id)).coverImage?.alt).toBe("Manos aplicando crema");
  });

  it("publishes when asked and refreshes the public pages", async () => {
    const { id } = await createDraft();
    const res = await send(id, { image, alt: "Piel hidratada", publish: "true" });
    expect(res.status).toBe(200);
    expect((await res.json()).post).toMatchObject({ id, status: "published", url: expect.stringMatching(/\/blog\/piel-lista$/) });
    expect(await posts.findPublished("piel-lista")).toMatchObject({ kind: "post", post: { coverImage: { alt: "Piel hidratada" } } });
    expect(revalidations).toBe(1);
  });

  it("keeps a published post published when only its cover changes", async () => {
    const { id } = await createDraft();
    await send(id, { image, publish: "true" });
    const res = await send(id, { image, alt: "Otra portada" });
    expect((await res.json()).post.status).toBe("published");
    expect(revalidations).toBe(2);
  });

  it("saves nothing when the post is not ready to publish", async () => {
    const { id } = await createDraft("corta");
    const res = await send(id, { image, publish: "true" });
    expect(res.status).toBe(422);
    expect((await res.json()).fieldErrors.description).toBeDefined();
    expect(await posts.getById(id)).toMatchObject({ status: "draft", coverImage: null });
    expect(storage.objects.size).toBe(0);
    expect(revalidations).toBe(0);
  });

  it("rejects missing or invalid fields", async () => {
    const { id } = await createDraft();
    const invalid: FormFields[] = [{}, { image: "texto" }, { image: new Blob(["hola"]) }, { image, publish: "yes" }, { image, alt: "x" }];
    for (const fields of invalid) expect((await send(id, fields)).status).toBe(422);
    expect((await sendBody(id, "{}")).status).toBe(400);
    expect((await posts.getById(id)).coverImage).toBeNull();
    expect(storage.objects.size).toBe(0);
  });

  it("answers 404 for unknown posts and 401 for bad tokens, uploading nothing", async () => {
    const { id } = await createDraft();
    expect((await send(UNKNOWN_ID, { image })).status).toBe(404);
    expect((await send("no-es-un-id", { image })).status).toBe(404);
    expect((await send(id, { image, publish: "true" }, "Bearer wrong")).status).toBe(401);
    expect(storage.objects.size).toBe(0);
  });
});
