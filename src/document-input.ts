export const maxChapters = 32;
export const maxInputBytes = 32 * 1024 * 1024;

export function documentInput(format: string) {
  if (format === "markdown" || format === "markdown-bundle") {
    return {
      extensions: /\.docx$/i,
      description: "Word 文档",
      min: 1,
      max: 1,
    };
  }

  return {
    extensions: /\.(md|markdown)$/i,
    description: "Markdown 文档",
    min: format === "epub" ? 2 : 1,
    max: format === "epub" ? maxChapters : 1,
  };
}

export function documentInputError(format: string, files: readonly Pick<File, "name" | "size">[]) {
  const rule = documentInput(format);
  if (files.length < rule.min || files.length > rule.max) {
    return rule.max === 1
      ? `请选择 1 份 ${rule.description}。`
      : `合并 EPUB 需要选择 ${rule.min} 至 ${rule.max} 份 Markdown 文档。`;
  }
  const invalid = files.filter((file) => !rule.extensions.test(file.name));
  if (invalid.length) {
    const names = invalid.map(({ name }) => `「${name}」`).join("、");
    if (format === "markdown" || format === "markdown-bundle") {
      const hint = invalid.every(({ name }) => /\.(md|markdown)$/i.test(name))
        ? "如果要把 Markdown 转成 Word，请切换到「Markdown 转 Word」。"
        : "请选择扩展名为 .docx 的文件。";
      return `当前是「Word 转 Markdown」，需要 Word 文件（.docx）。你选的是 ${names}。${hint}`;
    }

    const mode = format === "epub" ? "合并 Markdown 为 EPUB"
      : format === "docx" ? "Markdown 转 Word"
      : format === "pdf" ? "Markdown 转 PDF" : "Markdown 转 HTML";
    const hint = invalid.every(({ name }) => /\.docx$/i.test(name))
      ? "如果要将 Word 导出为 Markdown，请切换到「Word 转 Markdown」。"
      : "请选择扩展名为 .md 或 .markdown 的文件。";
    return `当前是「${mode}」，需要 Markdown 文件。你选的是 ${names}。${hint}`;
  }
  if (files.reduce((size, file) => size + file.size, 0) > maxInputBytes) {
    return "输入文件总大小不能超过 32 MB。";
  }
}
