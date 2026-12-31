# Unfurl

**基于 LikeC4 语义模型、零手写代码/基础设施提取器与自研 120fps Canvas 2D 变形渲染的原地展开架构画布。**

**[在线交互演示 →](https://zzqdeco.github.io/Unfurl/)** · [English README](README.md)

传统 C4 工具采用“页面跳转式钻取”，点进子系统即丢失外部全局上下文。**Unfurl** 将 `.c4`、TypeScript/Go/Rust/Python 代码库、Docker Compose 或 Kubernetes 架构渲染为单一连续的无限画布：任意容器均可**原地展开（Unfurl）与收起（Refurl）**，在保持空间记忆的同时追踪真实多跳调用链、可视化评审架构 Diff，并一键导出离线静态报告。

## 核心特性

- **零方言兼容官方 `.c4` + 多语言零手写架构提取**：通过防腐层 `@unfurl/c4-loader` 黑盒调用官方 `likec4` 引擎，也支持直接从 **TypeScript/JS（`--from ts`）**、**Go（`--from go`）**、**Rust Cargo（`--from rust`）**、**Python（`--from py`）** 与 **Docker Compose / Kubernetes YAML（`--from infra`）** 自动提取架构并保留精确行号（`sourceLocation`）。
- **子树局部冻结布局 + 无头 Canvas 2D 雷达缩略图（`M`）**：未受影响的已展开容器在 ELK 中以固定端口盒冻结（内部零漂移 `0.000px`，大场景增量展开提速 3–10×），聚光灯/爆炸半径切换 `< 1ms` 零计算复用；左下角零 React 玻璃雷达（`M` / `⇧M`）支持 120fps 点击拖拽漫游。
- **前沿切面投影与点边展开两端（Edge Unfurl）**：只需在最细粒度写关系，折叠父容器自动聚合 `×N` 汇总边，点击连线即可一键剥开调用双方最小祖先链。
- **原子级多跳爆炸半径（`A`）与精确路径展开（`P`）**：基于底层原子调用图计算上/下游影响面（彻底剔除折叠容器造成的虚假传递路径），支持指定 A ⇝ B 一键展开真实链路并同步到 URL `#trace=`。
- **架构演进视觉 Diff（`unfurl diff`）**：对比两份目录或 Git 提交（`unfurl diff --git main HEAD`），支持已删除节点/连线的幽灵虚线展示、折叠容器 `+A ~M -R` 聚合徽章、仅看变更模式（`M`）及 `N`/`⇧N` 变更跳转。
- **Node.js 原生兼容 CLI（`@zzqdeco/unfurl-cli`）、矢量 SVG 与单文件离线 HTML**：纯 Node.js ≥ 20（`npm`/`pnpm`/`yarn`/`npx`）与 Bun 均可零原生依赖运行；支持画布内 `X` 或 CLI `unfurl export` 导出矢量 SVG / 2× PNG，以及 `unfurl build --single-file` 生成双击即可离线浏览的单文件 `.html`。
- **双向代码跳转 VS Code / Cursor 插件（`.vsix`）**：侧边栏实时预览 `.c4` / TS / Go / Rust / Python / Infra 架构画布，按 `G` 跳转源码精确行号，或执行 `Unfurl: Reveal Element at Cursor` 反向定位并原地展开画布节点。
- **自研 120fps Canvas 2D 变形引擎**：可打断解析解临界阻尼弹簧、20 点弧长重采样连线拉链分叉动画、线段级 `rbush` 空间索引、零 `shadowBlur` 高帧率绘制与 3 级语义缩放 LOD。

## 快速开始（独立 CLI，原生支持 Node.js & Bun）

```bash
# 直接全局安装 Node.js 原生兼容 CLI（兼容 npm / pnpm / yarn / bun）：
npm install -g https://github.com/zzqDeco/Unfurl/releases/download/v0.4.0/zzqdeco-unfurl-cli-0.4.0.tgz

# 自动识别并实时监听 .c4、TS、Go、Rust、Python 或 Compose/K8s 目录
unfurl ./my-go-service --port 4321
unfurl ./my-rust-workspace --from rust --port 4321
unfurl ./my-python-app --from py --port 4321

# 导出无头矢量 SVG 或 100% 离线单文件交互式 HTML
unfurl export ./examples/ecommerce-platform --out arch.svg --theme light
unfurl build ./examples/ecommerce-platform --single-file --out arch.html

# 架构视觉 Diff（支持本地双目录或 Git 分支/提交对比）
unfurl diff --git main HEAD examples/ecommerce-platform --port 4321
unfurl diff ./v1 ./v2 --export diff.svg --only-changes
```

或在仓库内直接使用 Bun 开发启动：

```bash
bun install
bun run dev
```

## 作为库嵌入项目（`@zzqdeco/unfurl`）与 VS Code 插件

```bash
# 直接从 GitHub Release 压缩包安装（兼容 npm / pnpm / yarn / bun）：
npm add https://github.com/zzqDeco/Unfurl/releases/download/v0.4.0/zzqdeco-unfurl-0.4.0.tgz

# 安装 VS Code / Cursor 插件（从 GitHub Release 下载 .vsix）：
code --install-extension unfurl-vscode-0.4.0.vsix
```

```ts
import { mountUnfurl } from "@zzqdeco/unfurl";

const diagram = mountUnfurl(canvasElement, {
  theme: "dark",
  keyboardScope: "element", // 仅当画布获得焦点时响应键盘流，绝不抢占宿主页面快捷键
  syncUrlHash: false,
});

await diagram.loadModel(archModel);
await diagram.unfurl("mall");
const svg = diagram.exportSvg({ theme: "light" });
```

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
| **`A`** / **`P`** / **`S`** | 多跳爆炸半径（→ / ← / ↔）· 精确路径展开 · 1-Hop 聚光灯 |
| **`M` / `⇧M`** | 显隐左下角 Canvas 2D 缩略图雷达（Diff 模式下：`M` 切换仅看变更、`⇧M` 切换雷达） |
| **`N` / `⇧N`** | Diff 模式：跳至下一个 / 上一个变更节点 |
| **`X`** / **`G`** | 导出矢量 SVG / 2× PNG · 跳转源码行（IDE / VS Code） |
| **`⌘Enter` / `⌫`** | 将当前容器设为独立视野（Scope）/ 退回上一层视野 |
| **`/` / `⌘K` / `Ctrl+K`** | 全局模糊搜索任意深层组件并自动沿路径展开 |
| **`V`** → **`↑↓` / `1–9` / `↵`** | 打开预设 Views 菜单并纯键盘切换视图 |
| **`D` / `T` / `I`** · **`⌘Z` / `⇧⌘Z`** · **`?`** | 布局方向 · 主题 · 详情面板 · 撤销/重做 · 快捷键表 |

## 全量本地验证

```bash
bun run check
```

## 许可证

[Apache-2.0](LICENSE)
