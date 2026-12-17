# File Enhance MD (`file-enhance-md`)

[English](README.md) | 简体中文

面向 [Herdr](https://herdr.dev) 的面板增强插件（Mod）合集，包含两个可独立按需启用的 Mod：

- **`mods/file-enhance-md`** — 增强型只读 **Files** 面板，提供 Markdown 富文本预览、离线内联 Mermaid 图表、常规位图与 SVG 原色预览（含 Markdown 内联本地图片）、可拖动可缩放的无遮罩悬浮 **Lightbox** 窗口、全仓路径快速过滤，以及面向终端与 Coding Agent 的一键引用能力。
- **`mods/agents-enhance`** — 增强型 **Agents** 侧边栏面板，仅替换布局中的 `agents` 区块，在每个主 Agent 与子 Agent（helper）行的图标后常驻不截断的等宽 **Agent ID** 徽章（如 `t4`、`vps/t7`），并完整保留原生 `sheet-side` 的全部交互。

![File Enhance MD](preview.png)

## 核心特性

- **Markdown 渲染预览与源码视图**
  - `.md` / `.markdown` 文件默认以只读 **Preview** 模式打开，支持紧凑 YAML Frontmatter 展示、尖括号标签字面渲染（`.raw_html(false)`）、内联 Mermaid 图表与本地图片卡片，以及一键切换 **Source View**。
  - 非 Markdown 文本文件保持只读语法高亮与行号预览。
  - **预览缩放（`75%–200%`）**：支持顶部工具栏按钮、`Ctrl/Cmd + 滚轮` 与触控板双指捏合（自动持久化记忆），正文文字、内联图表与内联图片卡片同步缩放。
- **常规图片与 SVG 预览（独立文件 + Markdown 内联）**
  - 支持 `png`、`jpg`/`jpeg`、`webp`、`gif`、`bmp`、`ico` 与 `svg`，并在文件树和 **File Filter** 列表中显示专属图片图标。
  - 独立图片默认按 `min(Fit, 100%)` 居中展示（大图完整适配、小图标原尺寸不拉糊），提供独立于 Markdown 的 `25%–500%` 缩放控制、元信息栏（`W × H`、格式、体积）、持久化同步的 `Grid / Light / Dark` 透明底纹切换，以及按所在目录自然序的 `‹ / ›` 与左右方向键翻图。
  - `.svg` 文件保留作者原始配色，默认进入图片 **Preview** 并提供 **Preview / Source View** 一键切换（源码视图支持 XML 语法高亮与行选区引用；遇到损坏或超限 SVG 时提示原因并保留源码切换入口）。
  - Markdown **Preview** 自动渲染块级本地相对路径图片（支持可选标题、`<含空格路径>` 与 `%20` 转义），提供轻量卡片、`@相对路径` 引用与点击放大；严格拦截越出工作区根目录的路径与软链接，外链 `http(s)://`、句中行内小图与原始 `<img>` 标签保持离线原样不发起网络请求。
  - 体积预检保护（本地 **10 MiB** / 远程 SSH **5 MiB**）、未变更轮询按时间戳快路径跳过重传，以及按 SHA-256 落盘的有界磁盘缓存（最多 **64 个文件 / 100 MiB**，自动按最旧淘汰）。
- **离线内联 Mermaid 图表**
  - 内置预打包的纯 JS 无 DOM 引擎（`beautiful-mermaid`，零浏览器、零 CLI、零网络依赖），支持 Flowchart、Sequence、State、Class、ER 与 XY Chart，自动跟随 Herdr 亮/暗主题配色。
  - 遇到暂不支持的图种或语法错误时，优雅降级为高亮 Mermaid 源码块与提示，且每张图表支持独立 **Source / Graphic** 切换。
- **可拖动、可缩放的悬浮 Lightbox 窗口**
  - 点击任意内联图表、独立图片或 Markdown 内联图片卡片，即秒开无暗化/无模糊背景的悬浮 **Lightbox** 窗口（Mermaid 图表首帧复用预览图并后台静默升级高清光栅），可边看图边滚动阅读 Markdown 或操作终端。
  - 拖动**标题栏**可自由移动弹窗位置（Herdr 自动记住位置）；拖动**右下角手柄**、**右边缘**或**底边缘**可实时调整弹窗宽高。
  - 在画布中按住鼠标左键拖拽平移，直接滚动鼠标滚轮（无需修饰键）或捏合可围绕指针缩放。手动缩放范围为 `25%–500%`；若 `Fit` 低于 `25%`，可从全览逐步放大，不会直接跳到 `25%`。点击 `Fit` 或双击画布可重新居中适配。
  - 图片支持切换 `Grid / Light / Dark` 底纹。从独立图片打开时，可用 `‹ / ›` 或左右方向键翻图并同步底层面板。Lightbox 获得焦点时按 `Escape` 或点击 `Close` 可关闭。
- **一键引用到终端（Reference）**
  - 支持从 Markdown **Preview** 选区（浮动气泡或顶部按钮，精确提取原始 Markdown 源码片段）、**Source View** 选区（精确 1-based 行号 + 语言围栏，含 SVG 源码）、单个 **Diagram** 卡片、内联/独立图片或整个文件（`@相对路径`）生成结构化引用。
  - 主动作 **Reference** 将引用插入当前聚焦的终端/Agent 输入框且**不自动回车**（无活跃终端时自动降级为复制并弹提示）；**Copy** 仅复制到剪贴板。
- **全仓文件过滤与无打断热刷新**
  - 文件树顶部常驻精简搜索框，支持空格分隔多关键词、大小写不敏感的全仓路径匹配（尊重 `.gitignore`，展示前 100 条并保留 Git 状态标记），同时兼容本地与远程 SSH Space；按 `Escape` 清空并恢复原目录树展开状态。
  - 当外部工具或 Agent 修改当前打开的磁盘文本、图表或图片文件时自动热刷新预览与同目录列表；若用户正持有活跃选区，则等待选区释放后再刷新。

- **增强 Agents 面板（`mods/agents-enhance`）**
  - 独立 Mod，仅替换侧边栏 `agents` 区块；`spaces`、顶栏、底栏继续沿用 Herdr 原生 `sheet-side`，后续 Herdr 升级 Spaces/Worktree/Machines 时可自动同步。
  - **双行优先级视图、项目色联动与原生 `pane.rename` 重命名**：按优先级（Priority）排序时采用紧凑双行样式——第一行以与 Spaces 列表同色系（`shared("space.colors")`）的醒目彩字展示项目名及右侧时长/置顶/状态，第二行展示轻量无边框等宽 **Agent ID** 标签（如 `t4`、`t1y`、`vps/t7`）、优先显示的自定义 `pane_name`（未设置时回退 Tab/实时标题与程序名）及子 Agent 折叠按钮；悬停任意主 Agent 或已拥有 Pane 的子 Agent 均会出现编辑图标，点击直接唤起 Herdr 原生 `pane.rename` 弹窗（清空即恢复自动命名）。按 Space 分组时分组头带项目色块提亮并保持紧凑单行；子 Agent（helper）行保持单行树状连线与等宽 ID。
  - **Workspace 多选过滤与一键收起 Spaces**：在 `Agents` 标题栏新增 **Workspace 过滤弹窗**（支持多选、`Current`/`All` 快捷切换、`可见数/总数` 计数提示、`shared("agents.spaceFilter")` 跨重启记忆与已关闭空间自动清理，并同步作用于极窄栏与 `setAgentOrder` 快捷键切换），以及调用原生 `layout.toggle { id: "spaces" }` 一键隐藏/恢复 `Spaces` 区域的开关按钮，零侵入 `sheet-side` 与布局文件。
  - 完整保留原生 `sheet-side` 全部行为：支持按优先级 / 按 Space 分组排序（复用原生排序菜单）、置顶、子 Agent 树形折叠与阻塞强制展开、`Idle` 折叠态持久化、窄轨展开（拖窄低于 `160px` 松手自动吸合到极窄宽度，补齐顶边距并区分活跃/空闲分组）、`setAgentOrder` 快捷键导航，以及防远端时钟偏差的时长追踪。

## 安装使用

安装和运行本插件**不需要** Node.js 或 npm，内置 Mermaid 渲染器已预构建在 [`mods/file-enhance-md/`](mods/file-enhance-md/) 目录中。

### 方式一：在 Herdr 中让 Agent 一句话安装（推荐）

直接在 Herdr 里对你的 Agent 发送下面这句话即可：

> 帮我安装 `https://github.com/Sooodx/herdr-file-md` 里的 Herdr mod：把当前布局里的 `files` 区块替换为 `file-enhance-md`（保留 `"id": "files"` 和 `"props": { "bare": true }`），并可选将 `agents` 区块替换为 `agents-enhance`（`spaces`、顶栏和底栏继续保留原生 `sheet-side`）；如果我正在用官方 `main` 布局就先克隆一份，否则原地修改当前自定义布局，最后对每个已安装 mod 运行 `herdr-app check` 校验。

Agent 会按照 `~/.config/herdr-app/AGENTS.md` 自动安装 [`mods/file-enhance-md/`](mods/file-enhance-md/) 与/或 [`mods/agents-enhance/`](mods/agents-enhance/)、更新布局（不会破坏官方只读文件）并完成校验。

### 方式二：手动安装

1. **安装 Mod**（复制或软链接到 Herdr 的 `mods/` 目录）：
   ```sh
   git clone https://github.com/Sooodx/herdr-file-md.git
   ln -s "$PWD/herdr-file-md/mods/file-enhance-md" ~/.config/herdr-app/mods/file-enhance-md
   # 可选：同时安装增强 Agents 面板 Mod
   ln -s "$PWD/herdr-file-md/mods/agents-enhance" ~/.config/herdr-app/mods/agents-enhance
   ```

2. **克隆 Herdr 官方 `main` 布局**（Herdr 每次启动都会覆盖官方自带布局；若你已在用自定义布局可跳过此步）：
   ```sh
   herdr-app do layout.clone '{"name":"main","as":"main-file-md"}'
   ```

3. **将布局中的 `files` 区块指向 `file-enhance-md`**：编辑 `~/.config/herdr-app/layouts/main-file-md.json`（或你当前使用的自定义布局文件），保留 `"id": "files"` 与 `"props": { "bare": true }`，即可继续沿用顶部 Files 开关按钮及按 Space 记忆状态：
   ```json
   {
     "id": "files",
     "type": "block",
     "content": {
       "mod": "file-enhance-md",
       "props": {
         "bare": true
       }
     }
   }
   ```

   可选：若同时启用带 Agent ID 徽章的增强 Agents 面板，在同一布局文件中将 `agents` 区块指向 `agents-enhance`（`spaces`、顶栏、底栏继续保持原生 `sheet-side`）：
   ```json
   {
     "id": "agents",
     "type": "block",
     "content": {
       "mod": "agents-enhance"
     },
     "size": {
       "weight": 1
     },
     "min": 90
   }
   ```

4. **检查校验**：
   ```sh
   herdr-app check ~/.config/herdr-app/mods/file-enhance-md
   herdr-app check ~/.config/herdr-app/mods/agents-enhance
   ```

> **中文字体提示**：Mermaid 图表中的中日韩（CJK）文字依赖系统已安装的 CJK 字体（如 `Noto Sans CJK SC`、`PingFang SC` 或 `Microsoft YaHei`）。

## 开发与测试

```sh
# 运行无头行为测试套件（Node.js 内置 test runner）
npm test

# 重新构建 mods/file-enhance-md/beautiful-mermaid.js 与 THIRD-PARTY-NOTICES.txt
npm ci
npm run build:mermaid

# 在 Herdr 宿主环境中校验 Mod
herdr-app check ~/.config/herdr-app/mods/file-enhance-md
herdr-app check ~/.config/herdr-app/mods/agents-enhance
```

完整面向 `herdr.dev/mods` 的结构与行为说明见 [RECIPE.md](RECIPE.md)，截图所使用的示例 Markdown 文档见 [`examples/workflow.md`](examples/workflow.md)。

## 第三方开源许可

内置打包的 Mermaid 布局与渲染依赖及其许可证（MIT、BSD-2-Clause、EPL-2.0）详见 [`mods/file-enhance-md/THIRD-PARTY-NOTICES.txt`](mods/file-enhance-md/THIRD-PARTY-NOTICES.txt)。
