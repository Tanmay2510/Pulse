// Copies the Earth textures that ship with the `three-globe` npm package (MIT licence; the NASA
// imagery itself is public domain) into public/textures, where the website can load them.
// Run with: npm run textures -w @earth-pulse/web
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Find the three-globe package folder (walk up from its main file to its package.json).
const require = createRequire(import.meta.url);
let packageDir = dirname(require.resolve("three-globe"));
while (!existsSync(join(packageDir, "package.json")) || JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8")).name !== "three-globe") {
  const parent = dirname(packageDir);
  if (parent === packageDir) throw new Error("could not find the three-globe package");
  packageDir = parent;
}
const source = join(packageDir, "example", "img");
const target = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "textures");

const files = [
  "earth-blue-marble.jpg", // daytime Earth, 4096 px (desktop)
  "earth-day.jpg", // daytime Earth, 1600 px (phones / low-power)
  "earth-night.jpg", // city lights at night
  "earth-topology.png", // height map, for the bump (relief) effect
  "night-sky.png", // starfield background
];

mkdirSync(target, { recursive: true });
for (const file of files) {
  copyFileSync(join(source, file), join(target, file));
  console.log(`copied ${file}`);
}
