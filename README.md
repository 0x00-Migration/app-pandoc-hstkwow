# Pandoc for Dopame OS

在 Dopame 桌面里转换 Markdown、Word、HTML 和 EPUB。

## 原项目

[Pandoc 3.14](https://github.com/jgm/pandoc/releases/tag/3.14) · [对应源代码](https://github.com/jgm/pandoc/tree/3.14) · [原许可证和署名](src/vendor/COPYING.md)

## 改了什么

- [应用界面](index.html)增加文件选择、预览、保存和 EPUB 章节排序。
- [Bun 后端](src/server.ts)校验输入、调用 Pandoc，并把转换结果交回界面。
- [总管接口](src/actions.ts)调用同一个转换后端，把生成的文件保存到下载目录。
- [打包脚本](scripts/build-release.sh)校验并带上 Pandoc 官方 Linux x86_64 二进制。上游源码无补丁。

## 服务

Bun 后端接收应用页面同源的 `POST /api/convert`。在 Dopame 中，逻辑端口 3000 由运行时映射到 `$ACDE_APP_SOCKETS/3000.sock`。每次转换通过命令行启动随包的 Pandoc 3.14，并在完成后清理应用数据目录里的临时文件。无需现场安装数据库或其他服务。

## Mac 开发

安装 Bun 1.4+、macOS 版 Pandoc、Typst（Mac 可运行 `brew install typst` 来调试 PDF 导出），以及 [acdev 1.2.3](https://docs.dopame.ai/zh/start/install/)。需要安装本项目固定的 acdev 版本时，在仓库根目录运行：

```sh
bash scripts/install-acdev.sh
export PATH="$HOME/.acdev/bin:$PATH"
```

在仓库根目录运行：

```sh
bun install --frozen-lockfile
acdev dev
```

## 核心功能怎么验

输入区支持拖放，文件列表内可移除选错的文档。单文件转换接受 1 份对应格式的文档，合并 EPUB 接受 2–32 份 Markdown。

1. **Markdown → Word**。直接选择一份含标题和表格的 Markdown，点「开始转换」和「保存结果」。用 Word 或 LibreOffice 打开生成的 `.docx`，确认标题、正文和表格。
2. **Word → Markdown**。选上一步的 Word 文件，展开「预览内容」确认文字和竖线表格，再保存 `.md`。导出使用 GitHub Flavored Markdown。
3. **带目录的 HTML**。直接选择一份含多级标题的 Markdown，转换后展开「预览内容」，点击目录项，确认能跳到对应标题，再保存 `.html`。
4. **多份 Markdown → EPUB**。选择两份以上 Markdown，用「上移」调整顺序，保存 `.epub` 后打开，确认章节按界面顺序排列。

## 新功能

- **Markdown 转 PDF。** 选择「Markdown 转 PDF」，拖入一份含中文标题、表格或插图的 Markdown，转换后保存 `.pdf`，用 PDF 阅读器打开检查。引用本地图片时可授权读取 Markdown 所在文件夹。参赛包带 Typst 0.15.1 和思源黑体的 Noto Sans CJK SC 版，打开应用即可转换。
- **Word 转 Markdown 时将文档和原图一起保存。** 转换一份带内嵌图片的 `.docx`，点击「保存 Markdown 和图片（ZIP）」。解压后打开包内的 `.md`，确认引用指向同包的 `media/` 文件夹，且图片正常显示。不含嵌入图片的 Word 文件只提供「保存 Markdown」。
- **文件拖放和移除。** 在「输入文档」区域拖入文件，测试错误格式或数量时会提示原因；点文件旁的「移除」，确认它从待转换列表移除。合并 EPUB 时，可以移除选错的章节后补拖文件。
- **按相对路径读取插图。** 直接选择 Markdown 文件。转换发现本地插图后，点击「选择 Markdown 所在文件夹」并选择 Markdown 所在的文件夹，应用会自动继续转换。转换时应用会根据相对路径读取该文件夹及其子文件夹中的 PNG、JPEG 或 GIF。例如文档中的 `figures/实验图.png` 会自动读取其同级的 `figures` 子文件夹。合并带图的 EPUB 时，选择同一文件夹里的 Markdown。应用会列出无法读取的引用，也可以选择跳过缺失图片继续转换。
- **EPUB 章节排序。** 用「上移」调整顺序，保存后打开电子书，确认顺序与列表一致。
- **小窗口和折叠预览。** 应用默认以 540 × 550 的窗口打开。转换后先显示文件信息和保存按钮；Markdown 和 HTML 可以按需展开预览，长内容随窗口滚动。

## 总管

页面的转换方式、选择文件、文件列表、上移按钮、状态和保存按钮都有可识别的语义角色或名称。

应用注册四项直接调用。输入是下载目录中的文件名，转换结果也保存到下载目录并返回新文件名。生成文件名会加随机后缀，已有文件受保护。

| action | 参数 | 试用指令 |
| --- | --- | --- |
| `markdown_to_docx` | `{"file":"one.md"}` | 把下载目录里的 one.md 转成 Word |
| `docx_to_markdown` | `{"file":"input.docx"}` | 把下载目录里的 input.docx 转成 Markdown |
| `markdown_to_html` | `{"file":"one.md"}` | 把 one.md 转成带目录的 HTML |
| `merge_markdown_to_epub` | `{"files":["one.md","two.md"]}` | 按顺序把 one.md、two.md 合成 EPUB |

Markdown 转 Word、HTML 或 EPUB 的 action 也可以传入可选的 `images` 文件名数组。Word 转 Markdown 的 action 保存单个 `.md` 文件；含图 ZIP 从应用界面的结果区导出。

本机开发会话的下载目录默认是 `~/.local/share/acdev/places/downloads`。把样例文件放进去，启动 `acdev dev` 后，在另一个终端运行：

```sh
acdev action pandoc markdown_to_docx '{"file":"one.md"}'
acdev action pandoc docx_to_markdown '{"file":"input.docx"}'
acdev action pandoc markdown_to_html '{"file":"one.md"}'
acdev action pandoc merge_markdown_to_epub '{"files":["one.md","two.md"]}'
```

## AI 工具

使用 OpenAI Codex 编写应用、打包脚本和测试，并协助验证 Dopame 会话。

## 打包和提交

```sh
bun run typecheck
bun scripts/smoke-test.ts
acdev check --platform linux
bash scripts/build-release.sh
```

参赛包位于 `.acde/`。构建脚本校验 Pandoc、Typst 发布归档和中文字体的 SHA-256，由 `backend.files` 将 Linux x86_64 二进制、中文字体、许可证一起打包。也可把已下载的官方归档路径传给构建脚本。推送到赛事仓库后，GitHub Actions 会在 Linux 上用包里的 Pandoc 验证四项核心转换和 PDF 导出，并上传参赛包。

## 许可证

本仓库原创的 Dopame 移植代码采用 [MIT 许可证](LICENSE)。随包分发的 Pandoc、Typst 和中文字体各自适用随附的上游许可证。
