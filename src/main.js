import "./actions.ts";
import { documentInput, documentInputError, maxChapters } from "./document-input.ts";

const form = document.querySelector("form");
const target = document.querySelector("#target");
const pick = document.querySelector("#pick");
const pickFolder = document.querySelector("#pick-folder");
const skipImages = document.querySelector("#skip-images");
const statusActions = document.querySelector("#status-actions");
const dropZone = document.querySelector("#drop-zone");
const sourceHint = document.querySelector("#source-hint");
const outputMeta = document.querySelector("#output-meta");
const fileList = document.querySelector("#files");
const convert = document.querySelector("#convert");
const status = document.querySelector("#status");
const result = document.querySelector("#result");
const save = document.querySelector("#save");
const saveBundle = document.querySelector("#save-bundle");
const previewPanel = document.querySelector("#preview-panel");
const preview = document.querySelector("#preview");

let files = [];
let imageFolder;
let output;
let busy = false;

function setStatus(message = "", state) {
  if (state) status.dataset.state = state;
  else delete status.dataset.state;
  status.textContent = message;
}

function renderFiles() {
  fileList.hidden = files.length === 0;
  fileList.replaceChildren(...files.map((file, index) => {
    const item = document.createElement("li");
    const row = document.createElement("div");
    const filename = document.createElement("span");
    filename.className = "file-name";
    filename.textContent = file.name;
    const controls = document.createElement("span");
    controls.className = "file-controls";
    row.className = "file-row";
    row.append(filename, controls);
    item.append(row);
    if (target.value === "epub" && index > 0) {
      const up = document.createElement("button");
      up.type = "button";
      up.textContent = "上移";
      up.setAttribute("aria-label", `上移第 ${index + 1} 个文件 ${file.name}`);
      up.addEventListener("click", () => {
        [files[index - 1], files[index]] = [files[index], files[index - 1]];
        resetResult();
        setStatus();
        renderFiles();
        fileList.children[index - 1]?.querySelector("button")?.focus();
      });
      controls.append(up);
    }
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "移除";
    remove.className = "remove-file";
    remove.setAttribute("aria-label", `移除 ${file.name}`);
    remove.addEventListener("click", () => {
      files.splice(index, 1);
      if (!files.length) imageFolder = undefined;
      resetResult();
      setStatus();
      renderFiles();
      const next = fileList.children[Math.min(index, files.length - 1)]?.querySelector(".remove-file");
      (next || pick).focus();
    });
    controls.append(remove);
    return item;
  }));
  convert.disabled = busy || files.length === 0 || Boolean(documentInputError(target.value, files));
  const inputType = target.value === "markdown" ? "Word" : "Markdown";
  pick.textContent = `${files.length ? "更换" : "选择"} ${inputType} 文件`;
  sourceHint.textContent = target.value === "epub"
    ? `拖入 2–${maxChapters} 份 Markdown。${files.length ? `已选 ${files.length} 份，可继续拖入、排序或移除。` : ""}`
    : target.value === "markdown" ? "拖入 1 份 Word 文件（.docx）" : "拖入 1 份 Markdown 文件（.md、.markdown）";
}

function resetResult() {
  output = undefined;
  result.hidden = true;
  previewPanel.open = false;
  previewPanel.hidden = true;
  preview.replaceChildren();
  statusActions.hidden = true;
}

function setBusy(value) {
  busy = value;
  dropZone.setAttribute("aria-disabled", String(value));
  target.disabled = pick.disabled = pickFolder.disabled = skipImages.disabled = save.disabled = saveBundle.disabled = value;
  renderFiles();
  for (const button of fileList.querySelectorAll("button")) button.disabled = value;
}

target.addEventListener("change", () => {
  files = [];
  imageFolder = undefined;
  resetResult();
  renderFiles();
  setStatus();
});

function selectDocuments(incoming) {
  const error = documentInputError(target.value, incoming);
  if (error) {
    setStatus(error, "error");
    return;
  }
  files = incoming;
  imageFolder = undefined;
  resetResult();
  setStatus();
  renderFiles();
}

function isFileDrag(event) {
  return Array.from(event.dataTransfer?.types ?? []).includes("Files");
}

document.addEventListener("dragover", (event) => {
  if (!isFileDrag(event) || dropZone.contains(event.target)) return;
  event.dataTransfer.dropEffect = "none";
  dropZone.classList.remove("dragging");
});
document.addEventListener("drop", (event) => {
  if (isFileDrag(event)) event.preventDefault();
});
dropZone.addEventListener("dragover", (event) => {
  if (!isFileDrag(event)) return;
  event.dataTransfer.dropEffect = busy ? "none" : "copy";
  dropZone.classList.toggle("dragging", !busy);
  if (!busy) event.preventDefault();
});
dropZone.addEventListener("dragleave", (event) => {
  if (!dropZone.contains(event.relatedTarget)) dropZone.classList.remove("dragging");
});
dropZone.addEventListener("drop", (event) => {
  const incoming = Array.from(event.dataTransfer?.files ?? []);
  dropZone.classList.remove("dragging");
  if (!incoming.length) return;
  event.preventDefault();
  if (!busy) selectDocuments(target.value === "epub" ? [...files, ...incoming] : incoming);
});

pick.addEventListener("click", async () => {
  setBusy(true);
  try {
    const docx = target.value === "markdown";
    const handles = await window.showOpenFilePicker({
      multiple: documentInput(target.value).max > 1,
      types: [{
        description: docx ? "Word 文档" : "Markdown 文档",
        accept: docx
          ? { "application/vnd.openxmlformats-officedocument.wordprocessingml.document": [".docx"] }
          : { "text/markdown": [".md", ".markdown"] },
      }],
    });
    selectDocuments(await Promise.all(handles.map((handle) => handle.getFile())));
  } catch (error) {
    if (error.name !== "AbortError") setStatus(`无法打开：${error.message}`, "error");
  } finally {
    setBusy(false);
  }
});

pickFolder.addEventListener("click", async () => {
  setBusy(true);
  try {
    imageFolder = await window.showDirectoryPicker({ mode: "read" });
  } catch (error) {
    if (error.name !== "AbortError") setStatus(`无法打开文件夹：${error.message}`, "error");
    return;
  } finally {
    setBusy(false);
  }
  await convertFiles();
});

skipImages.addEventListener("click", () => {
  void convertFiles(true);
});

async function findFolderEntry(folder, name, kind) {
  try {
    return kind === "file" ? await folder.getFileHandle(name) : await folder.getDirectoryHandle(name);
  } catch (error) {
    if (error.name !== "NotFoundError") throw error;
  }

  const key = (value) => value.normalize("NFC").replace(/[\u00a0\u202f]/gu, " ");
  let match;
  for await (const entry of folder.values()) {
    if (entry.kind !== kind || key(entry.name) !== key(name)) continue;
    if (match) throw new Error(`有多个同名路径：${name}`);
    match = entry;
  }
  if (!match) throw new Error(`找不到 ${name}`);
  return match;
}

async function readReferencedImage(path) {
  const parts = path.split("/");
  if (parts.some((part) => !part || part === "." || part === ".." || /[\\\u0000]/u.test(part))) {
    throw new Error("路径超出所选文件夹");
  }
  let folder = imageFolder;
  const filename = parts.pop();
  for (const part of parts) folder = await findFolderEntry(folder, part, "directory");
  const handle = await findFolderEntry(folder, filename, "file");
  return handle.getFile();
}

const previewTags = new Set("A B BLOCKQUOTE BR CAPTION CODE DD DEL DIV DL DT EM H1 H2 H3 H4 H5 H6 HEADER HR I LI NAV OL P PRE S SECTION SPAN STRONG SUB SUP TABLE TBODY TD TH THEAD TR UL".split(" "));
const ignoredTags = new Set(["HEAD", "TITLE", "SCRIPT", "STYLE", "IFRAME", "OBJECT", "EMBED", "SVG", "MATH"]);

function renderHtml(html) {
  const template = document.createElement("template");
  template.innerHTML = html;
  const previewIds = new Map();
  const links = [];

  function append(source, destination) {
    for (const child of source.childNodes) {
      if (child.nodeType === 3) {
        destination.append(document.createTextNode(child.textContent));
      } else if (child.tagName === "IMG") {
        const image = document.createElement("img");
        image.alt = child.getAttribute("alt") || "";
        const source = child.getAttribute("src");
        if (/^data:image\/(?:png|jpeg|gif);base64,[a-z0-9+/=]+$/i.test(source || "")) {
          image.src = source;
          destination.append(image);
        } else {
          destination.append(document.createTextNode(image.alt));
        }
      } else if (previewTags.has(child.tagName)) {
        const element = document.createElement(child.tagName.toLowerCase());
        if (child.id) {
          element.id = `preview-heading-${previewIds.size + 1}`;
          if (!previewIds.has(child.id)) previewIds.set(child.id, element.id);
          else element.removeAttribute("id");
        }
        if (child.tagName === "A") links.push([element, child.getAttribute("href")]);
        append(child, element);
        destination.append(element);
      } else if (child.nodeType === 1 && !ignoredTags.has(child.tagName)) {
        append(child, destination);
      }
    }
  }

  append(template.content, preview);
  for (const [link, href] of links) {
    const id = href?.startsWith("#") && previewIds.get(href.slice(1));
    if (id) {
      link.href = `#${id}`;
      link.addEventListener("click", (event) => {
        event.preventDefault();
        document.getElementById(id).scrollIntoView();
      });
    }
  }
}

async function convertFiles(allowMissingImages = false) {
  if (busy || files.length === 0 || documentInputError(target.value, files)) return;

  resetResult();
  setBusy(true);
  setStatus("正在读取文档…", "working");
  try {
    const payload = new FormData();
    payload.set("target", target.value);
    for (const file of files) payload.append("files", file);
    const request = () => fetch("/api/convert", {
      method: "POST", headers: { Accept: "application/json" }, body: payload,
    });
    setStatus("正在转换文档…", "working");
    let response = await request();
    if (!response.ok && response.headers.get("Content-Type")?.startsWith("application/json")) {
      const { message, missingImages } = await response.json();
      if (!missingImages?.length) throw new Error(message);
      if (!imageFolder && !allowMissingImages) {
        statusActions.hidden = false;
        setStatus(`待获取 ${missingImages.length} 张插图。点击下方按钮，选择存放 Markdown 的文件夹，应用会继续转换。`, "warning");
        return;
      }
      const unreadable = [];
      if (imageFolder) {
        setStatus(`正在读取 ${missingImages.length} 张插图…`, "working");
        for (const path of missingImages) {
          try {
            payload.append("images", await readReferencedImage(path));
            payload.append("imagePaths", path);
          } catch {
            unreadable.push(path);
          }
        }
      }
      if (unreadable.length && !allowMissingImages) {
        statusActions.hidden = false;
        throw new Error(`所选文件夹里找不到或无法读取：${unreadable.join("、")}。请选择正确的文件夹，或跳过缺图。`);
      }
      if (allowMissingImages) payload.set("allowMissingImages", "1");
      setStatus("正在转换文档…", "working");
      response = await request();
    }
    if (!response.ok) throw new Error(await response.text());

    const data = await response.arrayBuffer();
    const packagedName = response.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1];
    if (!packagedName) throw new Error("后端未返回文件名。");
    const extension = packagedName.slice(packagedName.lastIndexOf("."));
    const stem = files[0].name.replace(/\.[^.]+$/, "").replace(/[<>:"/\\|?*]/g, "_");
    const name = files.length === 1 && stem ? `${stem}${extension}` : packagedName;
    output = { data, name, format: target.value };
    const exportedMedia = Number(response.headers.get("X-Pandoc-Exported-Media"));
    saveBundle.hidden = output.format !== "markdown" || exportedMedia < 1;
    save.textContent = output.format === "markdown" ? "保存 Markdown" : "保存结果";
    previewPanel.hidden = !["html", "markdown"].includes(output.format);
    const size = data.byteLength < 1024 ? `${data.byteLength} B` : `${(data.byteLength / 1024).toFixed(1)} KB`;
    outputMeta.textContent = `${name} · ${size}${exportedMedia ? ` · 含 ${exportedMedia} 个媒体文件，随 ZIP 保存` : ""}`;
    result.hidden = false;
    const skipped = Number(response.headers.get("X-Pandoc-Missing-Images"));
    if (skipped > 0) setStatus(`转换完成，已跳过 ${skipped} 张缺失插图。`, "warning");
    else setStatus("转换成功", "success");
  } catch (error) {
    setStatus(`转换失败：${error.message}`, "error");
  } finally {
    setBusy(false);
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  void convertFiles();
});

previewPanel.addEventListener("toggle", async () => {
  if (!previewPanel.open || !output || preview.childNodes.length) return;

  const current = output;
  if (current.format === "html") {
    renderHtml(new TextDecoder().decode(current.data));
    return;
  }

  const message = document.createElement("p");
  message.textContent = "正在渲染预览…";
  preview.append(message);
  try {
    const payload = new FormData();
    payload.set("target", "markdown-preview");
    payload.append("files", new File([current.data], current.name, { type: "text/markdown" }));
    const response = await fetch("/api/convert", { method: "POST", body: payload });
    if (!response.ok) throw new Error(await response.text());
    const html = await response.text();
    if (current !== output) return;

    preview.replaceChildren();
    renderHtml(html);
  } catch (error) {
    if (current === output) message.textContent = `无法渲染预览：${error.message}`;
  }
});

async function saveOutput(bundle = false) {
  if (!output || busy) return;

  const suggestedName = bundle ? output.name.replace(/\.md$/i, ".zip") : output.name;
  setBusy(true);
  try {
    const handle = await window.showSaveFilePicker({ suggestedName });
    let bytes = output.data;
    if (bundle) {
      setStatus("正在打包 Markdown 和图片…", "working");
      const payload = new FormData();
      payload.set("target", "markdown-bundle");
      payload.append("files", files[0]);
      const response = await fetch("/api/convert", { method: "POST", body: payload });
      if (!response.ok) throw new Error(await response.text());
      bytes = await response.arrayBuffer();
    }
    setStatus("正在保存文件…", "working");
    const writable = await handle.createWritable();
    await writable.write(bytes);
    await writable.close();
    setStatus(`保存成功：${handle.name}`, "success");
  } catch (error) {
    if (error.name === "AbortError") {
      setStatus("已取消保存。仍可再次保存转换结果。");
    } else {
      setStatus(`保存失败：${error.message}`, "error");
    }
  } finally {
    setBusy(false);
  }
}

save.addEventListener("click", () => { void saveOutput(); });
saveBundle.addEventListener("click", () => { void saveOutput(true); });
