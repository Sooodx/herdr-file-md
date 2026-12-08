# File Enhance MD (`file-enhance-md`)

[English](README.md) | 简体中文

面向 [Herdr](https://herdr.dev) 的增强型只读 **Files** 面板插件（Mod），提供 Markdown 富文本预览、离线内联 Mermaid 图表、可拖动可缩放的悬浮大图窗、全仓路径快速过滤，以及面向终端与 Coding Agent 的一键引用能力。

![File Enhance MD](preview.png)

## 核心特性

- **Markdown 渲染预览与源码视图**
  - `.md` / `.markdown` 文件默认以只读 **Preview** 模式打开，支持紧凑 YAML Frontmatter 展示、尖括号标签字面渲染（`.raw_html(false)`）以及一键切换 **Source View**。
  - 非 Markdown 文本文件保持只读语法高亮与行号预览。
  - **预览缩放（`75%–200%`）**：支持顶部工具栏按钮、`Ctrl/Cmd + 滚轮` 与触控板双指捏合（自动持久化记忆），正文文字与内联图表同步缩放。
- **离线内联 Mermaid 图表**
  - 内置预打包的纯 JS 无 DOM 引擎（`beautiful-mermaid`，零浏览器、零 CLI、零网络依赖），支持 Flowchart、Sequence、State、Class、ER 与 XY Chart，自动跟随 Herdr 亮/暗主题配色。
  - 遇到暂不支持的图种或语法错误时，优雅降级为高亮 Mermaid 源码块与提示，且每张图表支持独立 **Source / Graphic** 切换。
- **可拖动、可缩放的悬浮图表窗**
  - 点击任意内联图表即秒开无暗化/无模糊背景的悬浮窗（首帧直接复用预览图并后台静默升级高清光栅），可边看图边滚动阅读右侧 Markdown 或操作终端。
  - 拖动**标题栏**可自由移动弹窗位置（Herdr 自动记住位置）；拖动**右下角手柄**、**右边缘**或**底边缘**可实时调整弹窗宽高。
  - 画布内支持鼠标左键 2D 拖拽平移、直接滚轮/捏合围绕指针缩放（`25%–500%`）、点击 `Fit` 或双击画布居中适配（超宽图表支持低于 `25%` 完整显示），按 `Escape` 或点击 `Close` 关闭。
- **一键引用到终端（Reference）**
  - 支持从 Markdown **Preview** 选区（浮动气泡或顶部按钮，精确提取原始 Markdown 源码片段）、**Source View** 选区（精确 1-based 行号 + 语言围栏）、单个 **Diagram** 卡片或整个文件（`@相对路径`）生成结构化引用。
  - 主动作 **Reference** 将引用插入当前聚焦的终端/Agent 输入框且**不自动回车**（无活跃终端时自动降级为复制并弹提示）；**Copy** 仅复制到剪贴板。
- **全仓文件过滤与无打断热刷新**
  - 文件树顶部常驻精简搜索框，支持空格分隔多关键词、大小写不敏感的全仓路径匹配（尊重 `.gitignore`，展示前 100 条并保留 Git 状态标记），同时兼容本地与远程 SSH Space；按 `Escape` 清空并恢复原目录树展开状态。
  - 当外部工具或 Agent 修改当前打开的磁盘文件时自动热刷新预览与变更图表；若用户正持有活跃选区，则等待选区释放后再刷新。

## 安装使用

安装和运行本插件**不需要** Node.js 或 npm，内置 Mermaid 渲染器已预构建在 [`mods/file-enhance-md/`](mods/file-enhance-md/) 目录中。

1. **安装 Mod**（复制或软链接到 Herdr 的 `mods/` 目录）：
   ```sh
   git clone https://github.com/Sooodx/herdr-file-md.git
   ln -s "$PWD/herdr-file-md/mods/file-enhance-md" ~/.config/herdr-app/mods/file-enhance-md
   ```

2. **克隆 Herdr 官方 `main` 布局**（Herdr 每次启动都会覆盖官方自带布局）：
   ```sh
   herdr-app do layout.clone '{"name":"main","as":"main-file-md"}'
   ```

3. **在克隆布局中将 `files` 区块指向 `file-enhance-md`**：编辑 `~/.config/herdr-app/layouts/main-file-md.json`（保留 `"id": "files"` 与 `"props": { "bare": true }`，即可继续沿用顶部 Files 开关按钮及按 Space 记忆状态）：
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

4. **检查校验**：
   ```sh
   herdr-app check ~/.config/herdr-app/mods/file-enhance-md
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
```

完整面向 `herdr.dev/mods` 的结构与行为说明见 [RECIPE.md](RECIPE.md)，截图所使用的示例 Markdown 文档见 [`examples/workflow.md`](examples/workflow.md)。

## 第三方开源许可

内置打包的 Mermaid 布局与渲染依赖及其许可证（MIT、BSD-2-Clause、EPL-2.0）详见 [`mods/file-enhance-md/THIRD-PARTY-NOTICES.txt`](mods/file-enhance-md/THIRD-PARTY-NOTICES.txt)。
