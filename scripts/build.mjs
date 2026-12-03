import { cp, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";

const root = new URL("../", import.meta.url);
const files = ["index.ts", ...(await readdir(new URL("lib/", root)))
  .filter((name) => name.endsWith(".ts"))
  .map((name) => "lib/" + name)];

await mkdir(new URL("dist/server/lib/", root), { recursive: true });
await mkdir(new URL("dist/.openai/", root), { recursive: true });

for (const name of files) {
  const text = await readFile(new URL(name, root), "utf8");
  const js = stripTypeScriptTypes(text)
    .replace(/(from\s+["']\.{1,2}\/[^"']+)\.ts(["'])/g, "$1.js$2");
  const output = new URL("dist/server/" + name.replace(/\.ts$/, ".js"), root);
  await writeFile(output, js, "utf8");
}

await cp(new URL(".openai/hosting.json", root), new URL("dist/.openai/hosting.json", root));
console.log("Sites Worker build is ready in dist/server/");

