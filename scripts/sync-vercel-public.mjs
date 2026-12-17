import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const distDir = path.join(projectRoot, "dist");
const publicDir = path.join(projectRoot, "public");
const manifestPath = path.join(publicDir, ".peergold-vite-manifest.json");

async function exists(filePath) {
  try { await readFile(filePath); return true; }
  catch (error) { if (error.code === "ENOENT") return false; throw error; }
}

if (!(await exists(path.join(distDir, "index.html")))) {
  throw new Error("Vite output dist/index.html is missing. Run the Vite build first.");
}

await mkdir(publicDir, { recursive: true });
let previousFiles = [];
if (await exists(manifestPath)) {
  try {
    const parsed = JSON.parse(await readFile(manifestPath, "utf8"));
    if (Array.isArray(parsed.files)) previousFiles = parsed.files;
  } catch {
    throw new Error("The generated public asset manifest is invalid; refusing to delete files.");
  }
}

// Remove only files copied by this script on the previous build. Any manually
// maintained files in public/ are preserved.
for (const relativePath of previousFiles) {
  if (typeof relativePath !== "string" || relativePath.startsWith("/") || relativePath.includes("..")) continue;
  await rm(path.join(publicDir, relativePath), { force: true, recursive: true });
}

const copiedFiles = [];
async function copyTree(sourceDir, relativeDir = "") {
  const { readdir, stat } = await import("node:fs/promises");
  for (const name of await readdir(sourceDir)) {
    const sourcePath = path.join(sourceDir, name);
    const relativePath = path.posix.join(relativeDir.split(path.sep).join("/"), name);
    const info = await stat(sourcePath);
    if (info.isDirectory()) {
      await mkdir(path.join(publicDir, relativePath), { recursive: true });
      await copyTree(sourcePath, path.join(relativeDir, name));
    } else {
      await mkdir(path.dirname(path.join(publicDir, relativePath)), { recursive: true });
      await cp(sourcePath, path.join(publicDir, relativePath));
      copiedFiles.push(relativePath);
    }
  }
}

await copyTree(distDir);
await writeFile(manifestPath, JSON.stringify({ files: copiedFiles }, null, 2) + "\n");
console.log(`Synced ${copiedFiles.length} Vite build files into public/ for Vercel CDN delivery.`);
