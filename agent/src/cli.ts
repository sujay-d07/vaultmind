import { runTask } from "./run";

const question = process.argv.slice(2).join(" ").trim() || "Reliance or TCS?";
runTask(question)
  .then((r) => {
    console.log("\n=== Answer ===\n" + r.answer);
    process.exit(0);
  })
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
