import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { Resvg } from "@resvg/resvg-js";

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const outputPath = resolve(
  scriptDirectory,
  "../apps/vscode-extension/media/orqenly.png",
);

const svg = `
<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
  <rect width="256" height="256" rx="36" fill="#18181b"/>
  <path d="M99 52c-24-12-49 8-44 32-25 10-28 45-5 59-10 27 10 54 38 51 9 23 40 25 40 25V55s-14-10-29-3Z"
        fill="none" stroke="#f4f4f5" stroke-width="14" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M157 52c24-12 49 8 44 32 25 10 28 45 5 59 10 27-10 54-38 51-9 23-40 25-40 25V55s14-10 29-3Z"
        fill="none" stroke="#f4f4f5" stroke-width="14" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M84 109h44m44 0h-44M90 155h38m38 0h-38"
        fill="none" stroke="#22d3ee" stroke-width="12" stroke-linecap="round"/>
</svg>`;

const renderer = new Resvg(svg, {
  fitTo: { mode: "width", value: 256 },
});

await mkdir(dirname(outputPath), { recursive: true });
await writeFile(outputPath, renderer.render().asPng());
console.log(`Generated ${outputPath}`);
