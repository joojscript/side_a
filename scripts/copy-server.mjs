import { cp, mkdir } from "node:fs/promises";
import { join } from "node:path";

const source = join(process.cwd(), "dist", "server");
const target = join(process.cwd(), "electron", "app", "server");
await mkdir(target, { recursive: true });
await cp(source, target, { recursive: true, force: true });
