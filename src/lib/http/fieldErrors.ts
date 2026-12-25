import { z } from "zod";
import { ValidationError, type FieldErrors } from "@/lib/errors";

export const UNKNOWN_FIELD = "Campo desconocido.";
export const REPEATED_FIELD = "Envía este campo una sola vez.";
const REQUIRED_FIELD = "Este campo es obligatorio.";
/** Key for errors about the request body as a whole. */
const WHOLE_BODY = "body";

const spanish = z.locales.es().localeError;

/** Every unknown key gets its own entry; other issues are keyed by path, e.g. "cover.alt". */
function toFieldErrors(error: z.ZodError): FieldErrors {
  const entries = error.issues.flatMap((issue) =>
    issue.code === "unrecognized_keys"
      ? issue.keys.map((key) => [[...issue.path, key].join("."), UNKNOWN_FIELD])
      : [[issue.path.join(".") || WHOLE_BODY, issue.message]],
  );
  return Object.fromEntries(entries);
}

/** Parses an untrusted request body, reporting problems in Spanish per field. */
export function parseRequestBody<T>(schema: z.ZodType<T>, raw: unknown): T {
  const result = schema.safeParse(raw, {
    error: (issue) => (issue.code === "invalid_type" && issue.input === undefined ? REQUIRED_FIELD : spanish(issue)),
  });
  if (!result.success) throw new ValidationError("Invalid body", toFieldErrors(result.error));
  return result.data;
}

/**
 * The domain names fields its own way (`file`, `number`); this reports its
 * errors under the names the caller sent. Unlisted fields keep their name.
 */
export async function withRequestFieldNames<T>(names: ReadonlyMap<string, string>, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (!(err instanceof ValidationError)) throw err;
    const renamed = Object.entries(err.fieldErrors).map(([field, message]) => [names.get(field) ?? field, message]);
    throw new ValidationError(err.message, Object.fromEntries(renamed));
  }
}
