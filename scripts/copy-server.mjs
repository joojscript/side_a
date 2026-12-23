import { cp, mkdir } from "node:fs/promises";
import { join } from "node:path";

const source = join(process.cwd(), "dist", "server");
const target = join(process.cwd(), "electron", "app", "server");
const ytDlpSource = join(process.cwd(), "node_modules", "youtube-dl-exec", "bin");
const ytDlpTarget = join(target, "node_modules", "youtube-dl-exec", "bin");
await mkdir(target, { recursive: true });
await cp(source, target, { recursive: true, force: true });
await mkdir(ytDlpTarget, { recursive: true });
await cp(ytDlpSource, ytDlpTarget, { recursive: true, force: true });
