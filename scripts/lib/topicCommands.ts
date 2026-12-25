import { readFile } from "node:fs/promises";
import type { TopicService } from "@/lib/blog/topicService";
import type { Topic } from "@/lib/contracts/topics";
import { ValidationError } from "@/lib/errors";

export const USAGE = `Uso: npm run blog:topics -- <comando>
  list                    todos los temas y si ya se usaron
  next                    el siguiente tema libre
  show <número>           un tema completo
  add <archivo.json>      agrega una lista de temas
  use <número> <slug>     marca el tema como usado por ese artículo
  release <número>        vuelve a dejar libre el tema`;

const NO_DATE = "sin fecha ";
const JSON_INDENT = 2;

function usageError(): ValidationError {
  return new ValidationError("Invalid command", { comando: USAGE });
}

function parseNumber(value: string | undefined): number {
  if (!value || !/^\d+$/.test(value)) throw usageError();
  return Number(value);
}

function required(value: string | undefined): string {
  if (!value) throw usageError();
  return value;
}

async function readJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    throw new ValidationError("Unreadable file", { archivo: `No se pudo leer ${path} como JSON.` });
  }
}

const formatTopic = (topic: Topic) => JSON.stringify(topic, null, JSON_INDENT);

function formatRow(t: Topic): string {
  const post = t.postSlug ? ` → ${t.postSlug}` : "";
  return `${String(t.number).padStart(3)}  ${t.used ? "usado" : "libre"}  ${t.plannedFor ?? NO_DATE}  ${t.title}${post}`;
}

function formatList(topics: readonly Topic[]): string {
  const used = topics.filter((t) => t.used).length;
  const totals = `${topics.length} temas: ${used} usados, ${topics.length - used} libres`;
  return [...topics.map(formatRow), totals].join("\n");
}

/** Runs one topic command and returns the text to print. */
export async function runTopicCommand(args: readonly string[], topics: TopicService): Promise<string> {
  const [command, first, second] = args;
  switch (command) {
    case "list":
      return formatList(await topics.list());
    case "next": {
      const topic = await topics.next();
      return topic ? formatTopic(topic) : "No quedan temas libres.";
    }
    case "show":
      return formatTopic(await topics.get(parseNumber(first)));
    case "add":
      return `Temas agregados: ${await topics.add(await readJson(required(first)))}`;
    case "use": {
      const number = parseNumber(first);
      await topics.markUsed(number, required(second));
      return `Tema ${number} marcado como usado.`;
    }
    case "release": {
      const number = parseNumber(first);
      await topics.release(number);
      return `Tema ${number} libre de nuevo.`;
    }
    default:
      throw usageError();
  }
}
