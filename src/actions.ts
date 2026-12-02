/// <reference types="@acde/api/app" />

import { actions } from "acde:actions";
import { fs } from "acde:fs";
import { documentInput, maxChapters, maxInputBytes } from "./document-input";

const maxBytes = maxInputBytes;
const downloads = "downloads";
const outputs = {
  docx: "docx",
  markdown: "md",
  html: "html",
  epub: "epub",
};

function isFilename(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 &&
    value !== "." && value !== ".." && !/[/\\\u0000-\u001f]/u.test(value);
}

function handleConversion(format: keyof typeof outputs): Parameters<typeof actions.handle>[1] {
  return async (args, call) => {
    const params = args && typeof args === "object" ? args as Record<string, unknown> : {};
    const names = format === "epub" ? params.files : [params.file];
    const images = params.images ?? [];
    const rule = documentInput(format);
    if (!Array.isArray(names) || names.length < rule.min || names.length > rule.max ||
        !names.every((name) => isFilename(name) && rule.extensions.test(name)) ||
        !Array.isArray(images) || images.length > maxChapters ||
        (format === "markdown" && images.length > 0) ||
        !images.every((name) => isFilename(name) && /\.(png|jpe?g|gif)$/i.test(name))) {
      return { error: { code: "bad_args", message: "请提供下载目录中的文件名及正确扩展名。" } };
    }

    try {
      const files: string[] = names;
      const metadata = await Promise.all([...files, ...images].map((name) => fs.stat(downloads, name)));
      if (metadata.some((file) => file.kind !== "file") ||
          metadata.reduce((sum, file) => sum + file.size, 0) > maxBytes) {
        return { error: { code: "invalid_input", message: "请选择普通文件，且文件总大小不能超过 32 MB。" } };
      }

      const payload = new FormData();
      payload.set("target", format);
      for (const name of files) {
        call.signal.throwIfAborted();
        const file = await fs.readBytes(downloads, name);
        payload.append("files", new File([new Uint8Array(file.data)], name));
      }

      for (const name of images) {
        call.signal.throwIfAborted();
        const image = await fs.readBytes(downloads, name);
        payload.append("images", new File([new Uint8Array(image.data)], name));
      }

      call.progress(0.3, "正在转换文档");
      const response = await fetch("/api/convert", { method: "POST", body: payload, signal: call.signal });
      if (!response.ok) return { error: { code: "conversion_failed", message: await response.text() } };

      const bytes = new Uint8Array(await response.arrayBuffer());
      call.signal.throwIfAborted();
      const token = crypto.randomUUID().slice(0, 8);
      const stem = format === "epub" ? "book" : files[0].replace(/\.[^.]+$/, "");
      const filename = `${stem.slice(0, 80)}-${token}.${outputs[format]}`;
      await fs.writeFile(downloads, filename, bytes, { create: "new" });
      call.progress(1, "已保存到下载目录");
      return { ok: true, output: { directory: "downloads", filename } };
    } catch (error) {
      if (call.signal.aborted) return { error: { code: "cancelled", message: "转换已取消。" } };
      const message = error instanceof Error ? error.message : String(error);
      return { error: { code: "file_error", message } };
    }
  };
}

actions.handle("markdown_to_docx", handleConversion("docx"));
actions.handle("docx_to_markdown", handleConversion("markdown"));
actions.handle("markdown_to_html", handleConversion("html"));
actions.handle("merge_markdown_to_epub", handleConversion("epub"));
