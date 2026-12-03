import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
import { unzipSync } from "fflate";

const backendPath = process.argv[2] || "src/server.ts";
const { default: backend } = await import(resolve(backendPath));
const directory = await mkdtemp(join(tmpdir(), "pandoc-smoke-"));
const image = new File(
  [Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4b2AAAAORAWCUuX+lAAAAAElFTkSuQmCC", "base64")],
  "插图 1.png",
);
const chapter = new File(
  ["# 第一章\n\n| 项目 | 数量 |\n|---|---|\n| 样本 | 3 |\n\n![实验插图](figures/%E6%8F%92%E5%9B%BE%201.png)\n"],
  "chapter-one.md",
);
const nextChapter = new File(["# 第二章\n\n第二章正文。\n"], "chapter-two.md");

async function convert(target: string, files: File[], images: File[] = [], imagePaths: string[] = []) {
  const form = new FormData();
  form.set("target", target);
  for (const file of files) form.append("files", file);
  for (const attachment of images) form.append("images", attachment);
  for (const path of imagePaths) form.append("imagePaths", path);
  const response = await backend.fetch(new Request("http://acde.local/api/convert", {
    method: "POST", body: form,
  }));
  assert.ok(response.ok, await response.clone().text());
  return response;
}

function readZip(path: string, entry: string) {
  const result = Bun.spawnSync(["unzip", "-p", path, entry]);
  assert.equal(result.exitCode, 0, result.stderr.toString());
  return result.stdout.toString();
}

try {
  for (const [target, inputs] of [
    ["docx", [chapter, nextChapter]],
    ["markdown", [chapter]],
    ["epub", [chapter]],
    ["epub", Array.from({ length: 33 }, () => chapter)],
  ] as const) {
    const invalid = new FormData();
    invalid.set("target", target);
    for (const file of inputs) invalid.append("files", file);
    const rejected = await backend.fetch(new Request("http://acde.local/api/convert", { method: "POST", body: invalid }));
    assert.equal(rejected.status, 400);
    if (target === "markdown") {
      assert.match(await rejected.text(), /Word 转 Markdown.*\.docx.*chapter-one\.md.*Markdown 转 Word/);
    }
  }
  const missing = new FormData();
  missing.set("target", "docx");
  missing.append("files", chapter);
  const missingImage = await backend.fetch(new Request("http://acde.local/api/convert", { method: "POST", headers: { Accept: "application/json" }, body: missing }));
  assert.equal(missingImage.status, 422);
  assert.deepEqual((await missingImage.json()).missingImages, ["figures/插图 1.png"]);

  missing.set("allowMissingImages", "1");
  const skippedImage = await backend.fetch(new Request("http://acde.local/api/convert", { method: "POST", body: missing }));
  assert.ok(skippedImage.ok);
  assert.equal(skippedImage.headers.get("X-Pandoc-Missing-Images"), "1");

  const docx = await (await convert("docx", [chapter], [image], ["figures/插图 1.png"])).arrayBuffer();
  const docxPath = join(directory, "document.docx");
  await Bun.write(docxPath, docx);
  assert.match(readZip(docxPath, "word/document.xml"), /第一章/);
  assert.match(readZip(docxPath, "word/_rels/document.xml.rels"), /media\/[^"]+\.png/);

  const markdown = await (await convert("markdown", [new File([docx], "document.docx")])).text();
  assert.match(markdown, /第一章/);
  assert.match(markdown, /^\| 样本\s*\| 3\s*\|$/m);

  const bundle = await convert("markdown-bundle", [new File([docx], "图文.docx")]);
  assert.equal(bundle.headers.get("X-Pandoc-Exported-Media"), "1");
  const archive = unzipSync(new Uint8Array(await bundle.arrayBuffer()));
  const markdownWithMedia = new TextDecoder().decode(archive["图文.md"]);
  assert.equal(markdownWithMedia, markdown);
  const mediaPath = markdownWithMedia.match(/media\/[^"\s)]+\.png/)?.[0];
  assert.ok(mediaPath);
  assert.deepEqual(archive[mediaPath], new Uint8Array(await image.arrayBuffer()));

  const renderedMarkdown = await (await convert("markdown-preview", [new File([markdown], "document.md")])).text();
  assert.match(renderedMarkdown, /<h1[^>]*>第一章<\/h1>/);
  assert.match(renderedMarkdown, /<table>/);
  assert.match(renderedMarkdown, /<td>样本<\/td>/);

  const html = await (await convert("html", [chapter], [image])).text();
  assert.match(html, /<title>chapter-one<\/title>/);
  assert.match(html, /id="TOC"/);
  assert.match(html, /第一章/);
  assert.match(html, /<table>/);
  assert.match(html, /src="data:image\/png;base64,/);

  const epubPath = join(directory, "book.epub");
  await Bun.write(epubPath, await (await convert("epub", [chapter, nextChapter], [image])).arrayBuffer());
  const epubContents = readZip(epubPath, "*.xhtml");
  assert.match(epubContents, /第一章[\s\S]*第二章/);
  assert.match(epubContents, /media\/[^"]+\.png/);

  missing.set("target", "pdf");
  const skippedPdf = await backend.fetch(new Request("http://acde.local/api/convert", { method: "POST", body: missing }));
  assert.ok(skippedPdf.ok, await skippedPdf.clone().text());
  assert.equal(skippedPdf.headers.get("X-Pandoc-Missing-Images"), "1");

  const pdfResponse = await convert("pdf", [chapter], [image]);
  assert.equal(pdfResponse.headers.get("Content-Type"), "application/pdf");
  const pdf = new TextDecoder().decode(await pdfResponse.arrayBuffer());
  assert.ok(pdf.startsWith("%PDF-") && pdf.trimEnd().endsWith("%%EOF"));
  assert.match(pdf, /\/Subtype\s*\/Image/);

  console.log("Passed DOCX, Markdown, HTML preview output, EPUB, ZIP, and PDF smoke checks.");
} finally {
  await rm(directory, { recursive: true, force: true });
}
