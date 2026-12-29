# Unfurl

**基于 LikeC4 语义模型 + 自研 120fps Canvas 2D 变形渲染的原地展开架构画布。**

[English README](README.md)

传统 C4 工具采用“页面跳转式钻取”，点进子系统即丢失外部全局上下文。**Unfurl** 将 `.c4` 架构渲染为单一连续的无限画布：任意系统/子系统均可**原地展开（Unfurl）与收起（Refurl）**，在保持空间记忆（Mental Map）的同时实时聚合、分叉并追踪跨系统调用链。

## 核心特性

- **零方言兼容官方 `.c4`**：通过独立防腐层 `@unfurl/c4-loader` 黑盒调用官方 `likec4` 引擎产出纯净 `ArchModel` JSON，现有 `.c4` 仓库开箱即用。
- **前沿切面投影与关系自动上浮**：只需在最细粒度组件写调用关系，父级折叠态自动聚合为 `×N` 汇总边，逐层展开时自动精准落到内部子组件。
- **点边展开两端（Edge Unfurl）**：点击顶层系统间的聚合连线，即可查看底层原子调用列表并一键剥开调用双方的最小祖先路径。
- **保持空间记忆的增量复合布局**：基于 `elkjs`（`INCLUDE_CHILDREN` + `semiInteractive` 坐标种子 + 深度递减容器内边距）与焦点屏幕锚定补偿，展开时焦点节点稳如磐石、兄弟节点只礼貌退让不乱跳。
- **自研 120fps Canvas 2D 变形引擎**：可随时打断的解析解临界阻尼弹簧、20 点弧长重采样连线拉链分叉动画（Unzip/Zip）、`rbush` 空间索引拾取与 3 级语义缩放 LOD。
- **全局深搜（`Cmd+K`）与 URL 现场分享**：搜索任意深层未展开组件，回车自动沿祖先链一路原地展开并定位；展开状态实时同步到 URL Hash。

## 快速开始（独立工作台 & CLI）

```bash
bun install

# 启动交互式画布工作台（默认加载内置 4 层电商微服务 .c4 示例）
bun run dev

# 或使用本地 CLI 实时监听任意 .c4 目录
bun run build
bun run unfurl ./examples/ecommerce-platform --port 4321
```

## 作为库嵌入你的项目（`@zzqdeco/unfurl`）

Unfurl 的核心渲染、切面投影与增量布局引擎同时打包为框架无关的标准 ESM + `.d.ts` SDK（零 React 依赖，可嵌入 React / Vue / Svelte / 原生页面 / VS Code Webview / Electron / Tauri）：

```bash
# 通过 npm 安装（发布后）或直接从 GitHub Release .tgz 安装：
npm install @zzqdeco/unfurl
# 或直接安装 Release 压缩包（无需 npm 账号）：
bun add https://github.com/zzqDeco/Unfurl/releases/download/v0.2.0/zzqdeco-unfurl-0.2.0.tgz
```

```ts
import { mountUnfurl } from "@zzqdeco/unfurl";

const diagram = mountUnfurl(canvasElement, {
  theme: "dark",
  keyboardScope: "element", // 仅当画布获得焦点时响应键盘流，绝不抢占宿主页面快捷键
  syncUrlHash: false,
});

await diagram.loadModel(archModel); // 支持 @zzqdeco/unfurl-c4-loader 编译结果或任意 ArchModel JSON
await diagram.unfurl("mall");
// diagram.destroy() 一键释放所有事件与布局资源
```

本地可通过 `bun run build:packages && bun run smoke:packages` 构建并在隔离外部项目中验证 `.js` / `.d.ts` / `.tgz` 产物。

## 快捷键与纯键盘工作流

Unfurl 支持 **100% 脱离鼠标的纯键盘流**，同时兼容触控板与鼠标手势。随时在画布中按 `?` 打开内置快捷键速查表。

| 快捷键 / 手势 | 功能 |
| :--- | :--- |
| **`↑` `↓` `←` `→`**（按住 `⇧` 2× 加速） / **`⇧+H/J/K/L`** | 120fps 顺滑平移画布 |
| **`Space` + 左键拖拽** / **鼠标中键拖拽** | 临时抓手工具（悬停在节点上也可直接拖动画布） |
| **`+` / `=`**、**`-`**、**`0`**、**`F`** | 放大、缩小、重置 100%、全局自适应居中 |
| **`H` `J` `K` `L`** | 2D 空间方向切选相邻节点（左 / 下 / 上 / 右） |
| **`Tab` / `⇧Tab`** | 顺序遍历可见节点（或连线） |
| **`[` / `]`** | 跳到父容器 / 钻入首个子节点 |
| **`Enter` / `O`**（或双击） | 原地展开 / 收起当前节点（选中连线时展开两端） |
| **`⌥+Enter`**（或 `Alt` + 双击） | 递归展开整棵子树（上限保护 50 节点） |
| **`C` / `⇧C`** | 收起当前容器（或所属父容器）/ 全部收起 |
| **`E` / `⇧E`** → **`Enter`** | 遍历关联连线，弹出 Edge-Unfurl 并一键展开调用两端 |
| **`⌘Enter` / `⌫`** | 将当前容器设为独立视野（Scope）/ 退回上一层视野 |
| **`/` / `⌘K` / `Ctrl+K`** | 全局模糊搜索任意深层组件并自动沿路径展开 |
| **`V`** → **`↑↓` / `1–9` / `↵`** | 打开预设 Views 菜单并纯键盘切换视图 |
| **`S` / `D` / `T` / `I`** | 1-Hop 聚光灯 · 布局方向 · 暗/亮主题 · 详情面板开关 |
| **`⌘Z` / `⇧⌘Z`** · **`?`** · **`Esc`** | 撤销 / 重做 · 快捷键速查表 · 关闭浮层 / 清空选中 |

## 全量本地验证

```bash
bun run check
```

## 许可证

[Apache-2.0](LICENSE)
