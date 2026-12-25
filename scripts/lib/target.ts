/** Which database a script talks to, without credentials: host and name only. */
export function describeTarget(): string {
  const uri = process.env.MONGODB_URI ?? "";
  let host = "desconocido";
  try {
    host = new URL(uri).hostname;
  } catch {
    // Malformed URIs are rejected by the env validation right after this.
  }
  return `${host} / ${process.env.MONGODB_DB ?? "solaris"}`;
}
