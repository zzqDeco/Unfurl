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

## 快速开始

```bash
bun install

# 启动交互式画布工作台（默认加载内置 4 层电商微服务 .c4 示例）
bun run dev

# 或使用本地 CLI 实时监听任意 .c4 目录
bun run build
bun run unfurl ./examples/ecommerce-platform --port 4321
```

## 全量本地验证

```bash
bun run check
```

## 许可证

[Apache-2.0](LICENSE)
