import { mkdir, mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { zipSync } from "fflate";
import { homedir, tmpdir } from "node:os";
import { existsSync } from "node:fs";
import { basename, join } from "node:path";
import { documentInputError, maxInputBytes } from "./document-input";

const formats = new Map([
  ["pdf", { from: "markdown", name: "document.pdf", type: "application/pdf", options: [] }],
  ["docx", { from: "markdown", name: "document.docx", type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", options: [] }],
  ["markdown", { from: "docx", name: "document.md", type: "text/plain; charset=utf-8", options: ["--wrap=none"] }],
  ["markdown-bundle", { from: "docx", name: "document.zip", type: "application/zip", options: ["--wrap=none"] }],
  ["markdown-preview", { from: "gfm", name: "preview.html", type: "text/html; charset=utf-8", options: [] }],
  ["html", { from: "markdown", name: "document.html", type: "text/html; charset=utf-8", options: ["--standalone", "--toc"] }],
  ["epub", { from: "markdown", name: "book.epub", type: "application/epub+zip", options: [] }],
]);

const maxBytes = maxInputBytes;
const executable = process.platform === "linux"
  ? join(import.meta.dir, "vendor/pandoc")
  : Bun.which("pandoc");

const pdfVendor = join(import.meta.dir, "vendor/pdf");
const typst = process.platform === "linux"
  ? join(pdfVendor, "typst")
  : Bun.which("typst") ?? join(homedir(), ".local/bin/typst");

class ConversionError extends Error {}

async function runConverter(command: string[], directory: string, label: string) {
  const child = Bun.spawn(command, {
    cwd: directory, stdout: "ignore", stderr: "pipe",
  });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill("SIGKILL");
  }, 30_000);

  try {
    const [code, details] = await Promise.all([child.exited, new Response(child.stderr).text()]);
    if (timedOut) throw new ConversionError(`${label} 转换超时。`);
    if (code !== 0) throw new ConversionError(details.trim() || `${label} 转换失败。`);
  } finally {
    clearTimeout(timer);
  }
}

function runPandoc(args: string[], directory: string) {
  return runConverter([executable!, "--sandbox", ...args], directory, "Pandoc");
}

function imageMime(bytes: Uint8Array) {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (new TextDecoder().decode(bytes.subarray(0, 6)).match(/^GIF8[79]a$/)) return "image/gif";
  throw new ConversionError("插图仅支持 PNG、JPEG 和 GIF。");
}

function embedImages(
  node: unknown, resolveImage: (name: string) => string | undefined, missing: Set<string>,
  replaceMissingWithCaption = false,
) {
  if (Array.isArray(node)) {
    for (const item of node) embedImages(item, resolveImage, missing, replaceMissingWithCaption);
    return;
  }
  if (!node || typeof node !== "object") return;
  const element = node as { t?: string; c?: unknown[] };
  if (element.t === "Image" && Array.isArray(element.c?.[2])) {
    const target = element.c[2];
    const source = target[0];
    if (typeof source === "string" && !/^(?:[a-z][a-z0-9+.-]*:|\/|\\)/i.test(source)) {
      let path = source.split(/[?#]/, 1)[0];
      try {
        path = decodeURIComponent(path);
      } catch {
        // Match the original filename if it is not URL-encoded.
      }
      path = path.split("/").filter((part) => part !== ".").join("/");
      const image = resolveImage(path);
      if (image) target[0] = image;
      else {
        missing.add(path);
        if (replaceMissingWithCaption) {
          element.t = "Span";
          element.c = [["", [], []], element.c![1]];
        }
      }
    }
  }
  for (const value of Object.values(node)) embedImages(value, resolveImage, missing, replaceMissingWithCaption);
}

async function exportedMedia(directory: string, prefix = ""): Promise<string[]> {
  const entries = await readdir(join(directory, prefix), { withFileTypes: true });
  const paths: string[] = [];
  for (const entry of entries) {
    if (entry.name.includes("\\") || /[\u0000-\u001f]/u.test(entry.name)) continue;
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) paths.push(...await exportedMedia(directory, path));
    if (entry.isFile() && path !== "document.md") paths.push(path);
  }
  return paths;
}

export default {
  async fetch(request: Request) {
    if (request.method !== "POST" || new URL(request.url).pathname !== "/api/convert") {
      return new Response("Not found", { status: 404 });
    }

    if (Number(request.headers.get("Content-Length")) > maxBytes) {
      return new Response("文件总大小不能超过 32 MB。", { status: 413 });
    }
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return new Response("无法读取上传的文件。", { status: 400 });
    }

    const target = form.get("target");
    const allowMissingImages = form.get("allowMissingImages") === "1";
    const format = typeof target === "string" ? formats.get(target) : undefined;
    const uploads = form.getAll("files");
    const attachments = form.getAll("images");
    const imagePaths = form.getAll("imagePaths");
    const files = uploads.filter((file): file is File => file instanceof File);
    const imageFiles = attachments.filter((file): file is File => file instanceof File);
    if (!format || typeof target !== "string" || files.length !== uploads.length ||
        attachments.length !== imageFiles.length || files.length === 0 ||
        (imagePaths.length !== 0 && imagePaths.length !== imageFiles.length) ||
        imagePaths.some((path) => typeof path !== "string") ||
        (format.from !== "markdown" && imageFiles.length)) {
      return new Response("请选择转换所需的输入文件。", { status: 400 });
    }
    const invalidInput = documentInputError(target, files);
    if (invalidInput) return new Response(invalidInput, { status: 400 });
    if ([...files, ...imageFiles].reduce((total, file) => total + file.size, 0) > maxBytes) {
      return new Response("文件总大小不能超过 32 MB。", { status: 413 });
    }
    if (!executable || !await Bun.file(executable).exists()) {
      return new Response("找不到 Pandoc，请参考 README 的环境说明。", { status: 503 });
    }
    if (target === "pdf" && !await Bun.file(typst).exists()) {
      return new Response("找不到 PDF 排版引擎 Typst。Mac 开发环境可按 README 安装，Linux 参赛包已随包提供。", { status: 503 });
    }

    let directory: string | undefined;
    try {
      const workspace = await mkdtemp(join(process.env.ACDE_APP_DATA || tmpdir(), "pandoc-"));
      directory = workspace;
      const inputs = await Promise.all(files.map(async (file, index) => {
        const name = `input-${index}.${format.from === "docx" ? "docx" : "md"}`;
        await Bun.write(join(workspace, name), file);
        return name;
      }));

      let from = format.from;
      let sources = inputs;
      let missingImageCount = 0;
      if (format.from === "markdown") {
        const images = new Map<string, string>();
        const aliases = new Map<string, string | null>();
        // Pandoc can normalize non-breaking spaces in Markdown image URLs to ordinary spaces.
        const imageKey = (name: string) => name.normalize("NFC").replace(/[\u00a0\u202f]/gu, " ");
        for (const [index, file] of imageFiles.entries()) {
          const path = imagePaths[index];
          const name = (typeof path === "string" && path ? path : file.name).normalize("NFC");
          if (images.has(name)) throw new ConversionError(`有多个插图叫 ${name}，请使用不同的文件名。`);
          const bytes = new Uint8Array(await file.arrayBuffer());
          const data = `data:${imageMime(bytes)};base64,${Buffer.from(bytes).toString("base64")}`;
          images.set(name, data);
          const key = imageKey(name);
          aliases.set(key, aliases.has(key) ? null : data);
        }
        const astPath = join(workspace, "document.json");
        const reader = target === "pdf" ? "markdown-raw_attribute" : "markdown";
        await runPandoc(["--from", reader, "--to", "json", "-o", astPath, ...inputs], workspace);
        const ast = await Bun.file(astPath).json();
        if (target === "pdf") {
          // Keep document metadata, excluding Typst template overrides and code insertion fields.
          const documentFields = new Set(["title", "subtitle", "author", "date", "abstract"]);
          ast.meta = Object.fromEntries(Object.entries(ast.meta).filter(([key]) => documentFields.has(key)));
        }
        const missing = new Set<string>();
        embedImages(ast, (path) => {
          const exactPath = images.get(path.normalize("NFC"));
          if (exactPath) return exactPath;
          const name = basename(path);
          const key = imageKey(name);
          if (aliases.get(key) === null) throw new ConversionError(`插图名称可能指向多个文件：${name}。请只选择需要的那一张。`);
          return images.get(name.normalize("NFC")) ?? aliases.get(key) ?? undefined;
        }, missing, target === "pdf" && allowMissingImages);
        missingImageCount = missing.size;
        if (missingImageCount && !allowMissingImages) {
          const paths = [...missing];
          const message = `找不到引用的插图：${paths.join("、")}。请确认 Markdown 的相对路径和插图所在位置。`;
          if (request.headers.get("Accept") === "application/json") {
            return Response.json({ message, missingImages: paths }, { status: 422 });
          }
          throw new ConversionError(message);
        }
        if (imageFiles.length || target === "pdf") {
          await Bun.write(astPath, JSON.stringify(ast));
          from = "json";
          sources = [astPath];
        }
      }

      const extractsMedia = format.from === "docx";
      const outputDirectory = extractsMedia ? join(workspace, "markdown") : workspace;
      if (extractsMedia) {
        await mkdir(outputDirectory);
        sources = inputs.map((name) => join(workspace, name));
      }
      const output = join(outputDirectory, extractsMedia ? "document.md" : format.name);
      const pageTitle = target === "html" ? ["--metadata", `pagetitle=${files[0].name.replace(/\.[^.]+$/, "")}`] : [];
      const writer = extractsMedia ? "gfm" : target === "markdown-preview" ? "html" : target;
      const mediaOptions = extractsMedia ? ["--extract-media=."] : [];
      if (target === "pdf") {
        const fonts = join(pdfVendor, "fonts");
        const bundledFonts = existsSync(fonts);
        const font = bundledFonts ? "Noto Sans CJK SC" : "PingFang SC";
        const typesetSource = join(workspace, "document.typ");
        await runPandoc([
          "--from", from, "--to", "typst", "--standalone", "--extract-media=.",
          "--variable", "papersize=a4", "--variable", `mainfont=${font}`,
          "-o", typesetSource, ...sources,
        ], workspace);
        const fontOptions = bundledFonts ? ["--ignore-system-fonts", "--font-path", fonts] : [];
        await runConverter([typst, "compile", "--root", workspace, ...fontOptions, typesetSource, output], workspace, "PDF");
      } else {
        await runPandoc(["--from", from, "--to", writer, ...format.options, ...pageTitle, ...mediaOptions, "-o", output, ...sources], outputDirectory);
      }

      const media = extractsMedia ? await exportedMedia(outputDirectory) : [];
      let data: ArrayBuffer = await Bun.file(output).arrayBuffer();
      if (target === "markdown-bundle") {
        const sizes = await Promise.all(media.map((path) => stat(join(outputDirectory, path))));
        if (sizes.reduce((total, file) => total + file.size, data.byteLength) > 64 * 1024 * 1024) {
          throw new ConversionError("解包后的文档和图片总大小超过 64 MB，无法生成压缩包。");
        }

        const stem = basename(files[0].name).replace(/\.docx$/i, "").replace(/[<>:"/\\|?*\u0000-\u001f]/gu, "_");
        const entries: Record<string, Uint8Array> = Object.create(null);
        entries[`${stem || "document"}.md`] = new Uint8Array(data);
        for (const path of media) {
          entries[path] = new Uint8Array(await Bun.file(join(outputDirectory, path)).arrayBuffer());
        }
        data = new Uint8Array(zipSync(entries, { level: 1 })).buffer;
      }

      return new Response(data, {
        headers: {
          "Content-Type": format.type,
          "X-Pandoc-Missing-Images": String(missingImageCount),
          "X-Pandoc-Exported-Media": String(media.length),
          "Content-Disposition": `attachment; filename="${format.name}"`,
        },
      });
    } catch (error) {
      if (error instanceof ConversionError) return new Response(error.message, { status: 422 });
      console.error(error);
      return new Response("无法完成转换。", { status: 500 });
    } finally {
      if (directory) await rm(directory, { recursive: true, force: true }).catch(console.error);
    }
  },
};
