// Assembles src-tauri/resources for one build target: the built server and its browser assets, a Node runtime and yt-dlp.
//
// The desktop app is a webview around a local Node server, and an installed app cannot rely on the
// user having Node or yt-dlp, so both ship inside it. Each is a native executable, which is why this
// takes the *target* being built rather than the machine running it.
//
// Usage: node scripts/prepare-desktop.mjs [--target <rust target triple>]   (run `pnpm build` first)
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, cp, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const resources = join(root, "src-tauri", "resources");
const downloads = join(root, ".cache", "desktop");

const OFFICIAL_NODE = { version: "22.24.0", base: "https://nodejs.org/dist" };
// Node.js publishes no 32-bit x86 Linux builds; the unofficial builds stop at 20.x, which Astro 5 supports.
const X86_LINUX_NODE = { version: "20.20.2", base: "https://unofficial-builds.nodejs.org/download/release" };
const YT_DLP = "https://github.com/yt-dlp/yt-dlp/releases/latest/download";

/** Rust target triple -> the Node build and yt-dlp asset that run on it. */
const targets = {
  "x86_64-unknown-linux-gnu": { node: ["linux-x64"], ytDlp: { asset: "yt-dlp_linux" } },
  "aarch64-unknown-linux-gnu": { node: ["linux-arm64"], ytDlp: { asset: "yt-dlp_linux_aarch64" } },
  // 32-bit ARM yt-dlp is only published as a zip: an executable plus its _internal directory.
  "armv7-unknown-linux-gnueabihf": {
    node: ["linux-armv7l"],
    ytDlp: { zip: "yt-dlp_linux_armv7l.zip", executable: "yt-dlp_linux_armv7l" },
  },
  // There is no standalone 32-bit x86 yt-dlp; the Python zipapp runs there and needs python3 installed.
  "i686-unknown-linux-gnu": { node: ["linux-x86", X86_LINUX_NODE], ytDlp: { asset: "yt-dlp" } },
  "x86_64-apple-darwin": { node: ["darwin-x64"], ytDlp: { asset: "yt-dlp_macos" } },
  "aarch64-apple-darwin": { node: ["darwin-arm64"], ytDlp: { asset: "yt-dlp_macos" } },
  "x86_64-pc-windows-msvc": { node: ["win-x64"], ytDlp: { asset: "yt-dlp.exe" } },
  "i686-pc-windows-msvc": { node: ["win-x86"], ytDlp: { asset: "yt-dlp_x86.exe" } },
};

const argument = (name) => {
  const index = process.argv.indexOf(name);
  return index === -1 ? undefined : process.argv[index + 1];
};

const hostTarget = () => {
  const output = execFileSync("rustc", ["-vV"], { encoding: "utf8" });
  const host = output.match(/^host: (.+)$/m)?.[1];
  if (!host) throw new Error("Could not tell the host target from `rustc -vV`; pass --target");
  return host;
};

const target = argument("--target") ?? hostTarget();
const plan = targets[target];
if (!plan) {
  throw new Error(`Unsupported target ${target}. Supported: ${Object.keys(targets).join(", ")}`);
}
const windows = target.includes("windows");
const executable = (name) => (windows ? `${name}.exe` : name);

const download = async (url) => {
  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
};

/** Looks a file up in a `<sha256>  <name>` checksums list. */
const checksumFor = (list, name) => {
  for (const line of list.split("\n")) {
    const [hash, file] = line.trim().split(/\s+/);
    if (file === name) return hash;
  }
  throw new Error(`No checksum listed for ${name}`);
};

const verified = (data, expected, name) => {
  const actual = createHash("sha256").update(data).digest("hex");
  if (actual !== expected) throw new Error(`Checksum mismatch for ${name}: expected ${expected}, got ${actual}`);
  return data;
};

/** Extracts one archive member (or everything) into `directory`. */
const extract = (archive, directory, member) => {
  const members = member ? [member] : [];
  if (archive.endsWith(".zip")) {
    // Windows has no unzip but its own tar.exe reads zip files. Name it in full: a bare `tar` can be the GNU tar
    // that ships with Git Bash, which cannot read zips and takes `D:\...` for a remote host.
    if (process.platform === "win32") {
      const windowsTar = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe");
      execFileSync(windowsTar, ["-xf", archive, "-C", directory, ...members]);
    }
    else execFileSync("unzip", ["-q", "-o", archive, ...members, "-d", directory]);
  } else {
    execFileSync("tar", ["-xzf", archive, "-C", directory, ...members]);
  }
};

const installNode = async () => {
  const [platform, source = OFFICIAL_NODE] = plan.node;
  const stem = `node-v${source.version}-${platform}`;
  const archiveName = `${stem}.${windows ? "zip" : "tar.gz"}`;
  const archive = join(downloads, archiveName);
  await mkdir(downloads, { recursive: true });
  if (!existsSync(archive)) {
    console.log(`node ${source.version}: downloading ${archiveName}`);
    const checksums = (await download(`${source.base}/v${source.version}/SHASUMS256.txt`)).toString("utf8");
    const data = verified(await download(`${source.base}/v${source.version}/${archiveName}`), checksumFor(checksums, archiveName), archiveName);
    await writeFile(archive, data);
  }
  const scratch = await mkdtemp(join(tmpdir(), "side-a-node-"));
  try {
    const member = windows ? `${stem}/node.exe` : `${stem}/bin/node`;
    extract(archive, scratch, member);
    const destination = join(resources, "node");
    await mkdir(destination, { recursive: true });
    // Copy, not rename: the temp folder can be on another drive than the checkout (it is on Windows runners).
    await cp(join(scratch, member), join(destination, executable("node")));
    if (!windows) await chmod(join(destination, "node"), 0o755);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
  console.log(`node ${source.version}: ${platform}`);
};

const installYtDlp = async () => {
  const destination = join(resources, "yt-dlp");
  await mkdir(destination, { recursive: true });
  const checksums = (await download(`${YT_DLP}/SHA2-256SUMS`)).toString("utf8");
  const { asset, zip, executable: packaged } = plan.ytDlp;
  const name = asset ?? zip;
  const data = verified(await download(`${YT_DLP}/${name}`), checksumFor(checksums, name), name);
  if (asset) {
    await writeFile(join(destination, executable("yt-dlp")), data);
  } else {
    const scratch = await mkdtemp(join(tmpdir(), "side-a-ytdlp-"));
    try {
      const archive = join(scratch, name);
      await writeFile(archive, data);
      extract(archive, destination);
      await rename(join(destination, packaged), join(destination, "yt-dlp"));
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  }
  if (!windows) await chmod(join(destination, "yt-dlp"), 0o755);
  console.log(`yt-dlp: ${name}`);
};

const installServer = async () => {
  const built = join(root, "dist", "server");
  if (!existsSync(join(built, "entry.mjs"))) throw new Error("dist/server is missing; run `pnpm build` first");
  const destination = join(resources, "server");
  // The build bundles the server's dependencies, so node_modules is never needed except for sql.js below.
  await cp(built, destination, { recursive: true, filter: (source) => basename(source) !== "node_modules" });
  // The server serves the browser assets (CSS, scripts, images) from ../client, next to itself.
  if (!existsSync(join(root, "dist", "client"))) throw new Error("dist/client is missing; run `pnpm build` first");
  await cp(join(root, "dist", "client"), join(resources, "client"), { recursive: true });
  // Makes the server exit with the app (see the file); main.rs starts the server with --import on it.
  await cp(join(root, "src-tauri", "server-preload.mjs"), join(destination, "side-a-preload.mjs"));
  // sql.js is the one dependency that cannot be bundled (see astro.config.mjs); ship the files it loads.
  const sqlJs = join(root, "node_modules", "sql.js");
  const sqlTarget = join(destination, "node_modules", "sql.js");
  await mkdir(join(sqlTarget, "dist"), { recursive: true });
  await cp(join(sqlJs, "package.json"), join(sqlTarget, "package.json"));
  for (const file of ["sql-wasm.js", "sql-wasm.wasm"]) await cp(join(sqlJs, "dist", file), join(sqlTarget, "dist", file));
  console.log("server: dist/server, dist/client");
};

// Start from nothing but the README, so a build never carries over another target's executables.
await mkdir(resources, { recursive: true });
for (const entry of await readdir(resources)) {
  if (entry !== "README.md") await rm(join(resources, entry), { recursive: true, force: true });
}
console.log(`Preparing ${target}`);
await installServer();
await installNode();
await installYtDlp();
