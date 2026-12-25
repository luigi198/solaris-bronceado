/**
 * Manages the blog's topic plan, stored in MongoDB (`blog_topics`):
 *
 *   npm run blog:topics -- list
 *
 * Run it without a command to see them all. Credentials come from
 * .env.blog-draft (gitignored), the same database `blog:draft` uploads to.
 */
import { AppError, ValidationError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { getTopicService } from "@/lib/server/container";
import { describeTarget } from "./lib/target.ts";
import { runTopicCommand } from "./lib/topicCommands.ts";

const EXIT_OK = 0;
const EXIT_INVALID_INPUT = 1;
const EXIT_OPERATIONAL = 2;

async function run(args: readonly string[]): Promise<number> {
  try {
    console.log(`Base de datos: ${describeTarget()}`);
    console.log(await runTopicCommand(args, await getTopicService()));
    return EXIT_OK;
  } catch (err) {
    if (err instanceof ValidationError) {
      for (const [field, message] of Object.entries(err.fieldErrors)) console.error(`${field}: ${message}`);
      return EXIT_INVALID_INPUT;
    }
    if (err instanceof AppError && err.recoverable) {
      console.error(err.message);
      return EXIT_INVALID_INPUT;
    }
    logger.error("blog.topics.command_failed", { command: args[0], err });
    console.error("Error inesperado; revisa el log de arriba.");
    return EXIT_OPERATIONAL;
  }
}

// Exit explicitly: the cached Mongo client would otherwise keep the process alive.
process.exit(await run(process.argv.slice(2)));
