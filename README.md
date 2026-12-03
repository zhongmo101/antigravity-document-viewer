# Antigravity Document Viewer · 本地纯前端文档浏览器

**简体中文** · [English](README.en.md) · [AI Agent 一键安装指南 (`llms.txt`)](llms.txt)

一款为 **Google Antigravity** 打造的**零外部应用依赖、纯 JavaScript 离线文档浏览器插件**。无需安装 LibreOffice、Microsoft Office、Poppler 或 Python，在 Windows / macOS / Linux 上开箱即用，直接在 Antigravity 界面内流畅预览 **Word (`.docx`)、PDF (`.pdf`)、PowerPoint (`.pptx`)、Excel (`.xlsx` / `.xls` / `.ods` / `.csv`)、Markdown 与图片**。

---

## 核心特性

- **零本机办公软件依赖**：所有渲染引擎（`pdfjs-dist` + CJK 字体映射、`docx-preview`、`jszip`、`pptx-preview`、`xlsx`、`marked`）均离线打包在 `sidecars/viewer/vendor/` 中，仅依赖 Antigravity 自带 Node.js 运行时，100% 离线工作。
- **全格式覆盖**：
  - **Word (`.docx`)**：纯前端 OOXML 排版渲染（支持内嵌图片、表格、页眉页脚、分页、缩放、正文自由复制与关键词高亮搜索）。
  - **PDF (`.pdf`)**：Mozilla PDF.js 高分屏 Canvas 渲染 + 可选中文本层，支持连续滚动 / 单页 / 双页并排视图、缩略图侧栏、全文搜索、文本提取与一键下载。
  - **PowerPoint (`.pptx`)**：纯前端幻灯片引擎，支持幻灯片单页 / 列表双模式、键盘 `←` / `→` 翻页与幻灯片全文搜索。
  - **Excel / 表格 (`.xlsx` / `.xlsm` / `.xls` / `.ods` / `.csv` / `.tsv`)**：多工作表切换、表头冻结、UTF-8 / GB18030 自动解码与实时行筛选。
  - **Markdown / 文本 / 图片**：内置 GitHub 风格 Markdown 渲染与高清图片预览。
- **与 Antigravity 对话原生联动**：
  - 自动同步当前工作区目录，支持目录树浏览、递归搜索、最近打开记录、路径直达与拖拽文件预览。
  - 一键将当前页 / 选中文本与批注通过 **「发到对话」** 附加到下一次提问中。
  - 自适应 Antigravity 浅色 / 深色主题。
- **默认零改盘，按需开启点击直开**：
  - 默认作为标准 Antigravity 原生插件安装到 `~/.gemini/config/plugins/document-viewer/`，**不修改 `app.asar`**。
  - 可选提供可逆 CLI 命令 `enable-inline-preview`：开启后，在任意对话中直接点击 `.docx` / `.pptx` / `.xlsx` 链接时，自动替换「此文件类型不支持预览。」占位页并原地渲染文档。

---

## 快速安装

### 方式一：让 AI 智能体一键安装（推荐）

在 Antigravity 对话框中直接发送：

```text
请读取 https://raw.githubusercontent.com/zhongmo101/antigravity-document-viewer/main/llms.txt 并帮我安装 Document Viewer 插件。
```

### 方式二：命令行安装（Windows / macOS / Linux 通用）

仓库已内置离线编译好的 `sidecars/viewer/vendor/`，**无需执行 `npm install`**：

```bash
git clone https://github.com/zhongmo101/antigravity-document-viewer.git
cd antigravity-document-viewer
node bin/cli.mjs install
```

安装完成后无需重启客户端，直接在 Antigravity 右侧栏打开 **「文档浏览器」** 即可使用（或在自定义/插件页管理）。

### （可选）开启点击对话文件链接原地预览

默认安装仅启用原生侧栏面板，完全不触碰客户端核心文件。如果你希望在会话里**直接点击 `.docx` / `.pptx` / `.xlsx` 链接时直接在右侧标签页内渲染**（而非显示「此文件类型不支持预览。」），请先完全退出 Antigravity 客户端后执行：

```bash
# 启用点击直开桥接（自动备份原文件并做全量哈希与 JS 语法校验）
# Linux 系统若安装在 /opt/antigravity 需要加 sudo
node bin/cli.mjs enable-inline-preview

# 随时一键无损移除桥接
node bin/cli.mjs disable-inline-preview
```

> **macOS 提示**：若应用包启用了 `ElectronAsarIntegrity`，CLI 会默认拦截改盘以保护官方签名，推荐直接使用零改盘侧栏模式。

---

## 常用 CLI 命令

```bash
node bin/cli.mjs install                  # 全局安装纯原生侧栏插件
node bin/cli.mjs install --workspace      # 仅在当前工作区安装
node bin/cli.mjs status                   # 查看安装状态、Sidecar 运行状态与桥接状态
node bin/cli.mjs uninstall                # 卸载插件
node bin/cli.mjs enable-inline-preview    # [可选] 开启点击对话文件原地预览桥接
node bin/cli.mjs disable-inline-preview   # [可选] 移除原地预览桥接
```

---

## 开发与测试

```bash
# 如需从 npm 重新同步离线前端渲染库：
npm install
npm run build:vendor

# 运行自动化测试套件：
npm test
```

---

## 开源协议与致谢

本项目采用 [MIT License](LICENSE) 开源。内置纯前端渲染库的版权与协议声明详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
