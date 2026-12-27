import { cp, mkdir } from "node:fs/promises";
import { join } from "node:path";

const root = process.cwd();
const source = join(root, "dist", "server");
const targets = [
  source,
  join(root, "electron", "app", "server"),
];
const ytDlpSource = join(root, "node_modules", "youtube-dl-exec", "bin");
const sqliteSource = join(root, "node_modules", "sql.js") + "/";

// Capacitor replaces electron/app with dist after this script runs. Put runtime
// dependencies in both trees so they survive that replacement, while still
// supporting direct execution of dist/server during development.
for (const target of targets) {
  if (target !== source) {
    await mkdir(target, { recursive: true });
    await cp(source, target, { recursive: true, force: true });
  }
  const ytDlpTarget = join(target, "node_modules", "youtube-dl-exec", "bin");
  const sqliteTarget = join(target, "node_modules", "sql.js");
  await mkdir(ytDlpTarget, { recursive: true });
  await cp(ytDlpSource, ytDlpTarget, { recursive: true, force: true });
  await mkdir(sqliteTarget, { recursive: true });
  await cp(sqliteSource, sqliteTarget, { recursive: true, force: true });
}
