import sharp from "sharp";
import { beforeEach, describe, expect, it } from "vitest";
import { MemoryStorage } from "../../../test/memoryStorage";
import { fakeClock, setupTestDb } from "../../../test/mongo";
import { PostService } from "@/lib/blog/postService";
import { ImageService } from "@/lib/images/imageService";
import { MongoPostRepository } from "@/lib/storage/mongo/postRepository";
import { attachCoverResponse } from "./coverApi";

type FormFields = Record<string, string | Blob>;

/** Runs `during` while the cover is being stored, like someone using the admin mid-upload. */
class BusyStorage extends MemoryStorage {
  during: () => Promise<unknown> = async () => undefined;

  override async put(key: string, body: Buffer, contentType: string): Promise<string> {
    await this.during();
    return super.put(key, body, contentType);
  }
}

const getDb = setupTestDb();
const TOKEN = "t".repeat(43);
const IMAGE_BASE = "https://img.example.com";
const UNKNOWN_ID = "0".repeat(24);
const TITLE = "Cómo preparar tu piel para la playa";

describe("attachCoverResponse", () => {
  let storage: BusyStorage;
  let clock: ReturnType<typeof fakeClock>;
  let imageBaseUrl: string | null;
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
      getCoverDeps: async () => ({ posts, images: new ImageService(storage, IMAGE_BASE), imageBaseUrl }),
      revalidateBlog: () => {
        revalidations += 1;
      },
    });

  beforeEach(async () => {
    revalidations = 0;
    storage = new BusyStorage(IMAGE_BASE);
    clock = fakeClock();
    imageBaseUrl = IMAGE_BASE;
    posts = new PostService(new MongoPostRepository(getDb()), clock.now, IMAGE_BASE, new ImageService(storage, IMAGE_BASE));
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

  it("rejects unknown fields instead of silently leaving a draft", async () => {
    const { id } = await createDraft();
    const res = await send(id, { image, Publish: "true", published: "true" });
    expect(res.status).toBe(422);
    expect((await res.json()).fieldErrors).toEqual({ Publish: "Campo desconocido.", published: "Campo desconocido." });
    expect(await posts.getById(id)).toMatchObject({ status: "draft", coverImage: null });
    expect(storage.objects.size).toBe(0);
  });

  it("names the request's own fields in errors", async () => {
    const { id } = await createDraft();
    const fieldErrors = async (fields: FormFields) => (await (await send(id, fields)).json()).fieldErrors;
    expect(await fieldErrors({ image: new Blob(["hola"]) })).toEqual({ image: expect.stringMatching(/Formato no permitido/) });
    expect(await fieldErrors({ image, alt: "x" })).toEqual({ alt: expect.any(String) });
    expect(await (await send(UNKNOWN_ID, { image })).json()).toEqual({ error: `No existe el artículo ${UNKNOWN_ID}.` });
  });

  it("keeps an admin edit saved during the upload", async () => {
    const { id, slug, description, seoTitle, contentMarkdown } = await createDraft();
    const { updatedAt } = await posts.getById(id);
    storage.during = () => {
      clock.advance(1_000);
      return posts.update(id, { title: "Título nuevo", slug, description, seoTitle, contentMarkdown, coverImage: null }, "draft", updatedAt);
    };
    expect((await send(id, { image, alt: "Portada" })).status).toBe(200);
    expect(await posts.getById(id)).toMatchObject({ title: "Título nuevo", coverImage: { alt: "Portada" } });
  });

  it("does not republish a post unpublished during the upload", async () => {
    const { id } = await createDraft();
    await send(id, { image, publish: "true" });
    const { updatedAt } = await posts.getById(id);
    storage.during = () => {
      clock.advance(1_000);
      return posts.unpublish(id, updatedAt);
    };
    const res = await send(id, { image });
    expect((await res.json()).post.status).toBe("draft");
    expect(await posts.findPublished("piel-lista")).toEqual({ kind: "missing" });
  });

  it("removes the upload when an edit made meanwhile blocks publishing", async () => {
    const { id, title, slug, seoTitle, contentMarkdown } = await createDraft();
    const { updatedAt } = await posts.getById(id);
    storage.during = () => {
      clock.advance(1_000);
      return posts.update(id, { title, slug, description: "corta", seoTitle, contentMarkdown, coverImage: null }, "draft", updatedAt);
    };
    expect((await send(id, { image, publish: "true" })).status).toBe(422);
    expect(await posts.getById(id)).toMatchObject({ status: "draft", description: "corta", coverImage: null });
    expect(storage.objects.size).toBe(0);
  });

  it("rejects repeated fields and a field called __proto__", async () => {
    const { id } = await createDraft();
    const form = new FormData();
    form.append("image", image);
    form.append("publish", "true");
    form.append("publish", "false");
    form.append("__proto__", "x");
    const res = await sendBody(id, form);
    expect(res.status).toBe(422);
    expect(Object.entries((await res.json()).fieldErrors)).toEqual([
      ["publish", "Envía este campo una sola vez."],
      ["__proto__", "Campo desconocido."],
    ]);
    expect(await posts.getById(id)).toMatchObject({ status: "draft", coverImage: null });
  });

  it("answers 500, not a field error, when the image URL is not configured", async () => {
    const { id } = await createDraft();
    imageBaseUrl = null;
    expect((await send(id, { image })).status).toBe(500);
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
