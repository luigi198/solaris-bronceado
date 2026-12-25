import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";

const SLUG_TAKEN_MESSAGE = "Ya existe un artículo con este slug.";

export function postNotFound(id: string): NotFoundError {
  return new NotFoundError(`No existe el artículo ${id}.`);
}

/** The post is no longer the version the caller was working on. */
export function postChanged(id: string): ConflictError {
  return new ConflictError(`El artículo ${id} cambió desde que se abrió.`, "updatedAt");
}

export function slugTaken(): ValidationError {
  return new ValidationError("Slug taken", { slug: SLUG_TAKEN_MESSAGE });
}

/** A concurrent save can still win the unique index; report it like a taken slug. */
export async function withSlugConflictMapped<T>(op: () => Promise<T>): Promise<T> {
  try {
    return await op();
  } catch (err) {
    if (err instanceof ConflictError) throw slugTaken();
    throw err;
  }
}
