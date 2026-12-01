# 拼图工坊 · PIC TO PUZZLE

拼图工坊是一个把内置图片或本机图片变成凹凸拼图的浏览器游戏。项目使用 React 19、TypeScript 和 Vite，工作区由 Konva 绘制，Zustand 管理游戏状态，IndexedDB 保存最近一局。应用可静态部署，图片在浏览器内处理和保存，无需后端或账号。

## 本地开发

建议使用 **Node.js 24** 和 npm，与仓库的 GitHub Actions 环境一致。

```sh
npm ci
npm run dev
```

打开 Vite 在终端中输出的地址。在首页点击虚线框上方的「选择内置图片」，再从图库选图。也可以点击虚线框内的「选择本机图片」或拖入图片。选好难度后即可开局。游戏中的「更换图片」也提供这两种来源。开发模式下应用不会注册 Service Worker。验证生产版的离线行为时，请运行 `npm run build` 和 `npm run preview`。

## 添加内置图片

把 `.jpg`、`.jpeg`、`.png` 或 `.webp` 图片直接放进 [`src/assets/puzzles/`](src/assets/puzzles/)，扩展名大小写均可。图片列表按文件名排序，名称取文件名去掉扩展名后的部分。开发服务器和生产构建会自动生成 WebP 缩略图，选中后开始准备工作图。重新运行 `npm run build` 并部署 `dist/` 即可更新列表和离线缓存，无需编辑代码或清单。图片需要符合下方的大小和尺寸要求。

## 图片与操作

- 接受 JPG、PNG 和 WebP。源文件上限为 60 MiB、4000 万像素，应用会根据文件签名识别格式，并在解码前读取图像尺寸。
- 图片等比缩小到长边至多 1800 像素，宽和高均须至少为 20 像素。较小的图片保留尺寸，所有图片统一转换为供画布和存档使用的 PNG。
- 五档难度按图片比例推荐行列。自定义行数和列数须为正整数，行数不能超过工作图高度，列数不能超过工作图宽度，总块数为 2–400。
- 鼠标可拖动碎片、滚轮缩放、拖动空白处平移，或按住空格拖动画布。触屏可用单指拖动碎片或平移，使用底部按钮缩放。小屏幕的参考图和显示选项收在「辅助工具」中。
- 聚焦拼图工作区后，用方向键选中碎片，按 `Enter` 拿起或放下。拿起后用方向键移动，按住 `Shift` 加速，按 `Esc` 取消。参考底图、透明度和拼图轮廓可以分别调整。

## 代码入口

| 路径                                                                                                                                         | 职责                                                  |
| -------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| [`src/main.tsx`](src/main.tsx)、[`src/app/App.tsx`](src/app/App.tsx)                                                                        | 挂载应用，协调图片导入、开局、恢复和保存              |
| [`src/home/`](src/home/)、[`src/game/GameScreen.tsx`](src/game/GameScreen.tsx)、[`src/game/SettingsDialog.tsx`](src/game/SettingsDialog.tsx) | 首页、游戏页和难度设置                                |
| [`src/browser/image.ts`](src/browser/image.ts)                                                                                             | 读取图片文件头、解码、缩放和生成 PNG                  |
| [`src/game/rules.ts`](src/game/rules.ts)、[`src/game/jigsaw.ts`](src/game/jigsaw.ts)                                                        | 行列推荐、网格坐标、碎片轮廓、散放和吸附              |
| [`src/game/Board.tsx`](src/game/Board.tsx)、[`src/game/store.ts`](src/game/store.ts)                                                        | 画布交互、游戏状态与计时                              |
| [`src/browser/persistence.ts`](src/browser/persistence.ts)                                                                                 | 存档校验、版本兼容、写入队列和跨标签页冲突检测        |
| [`src/browser/offline.ts`](src/browser/offline.ts)、[`vite.config.ts`](vite.config.ts)                                                      | 注册 Service Worker，在构建时生成预缓存清单和 `sw.js` |

碎片坐标以工作图像素为单位，缩放和平移只改变视图。相邻碎片以相反方向使用同一条贝塞尔曲线，绘制和命中检测共用轮廓。放下碎片时，若它距自身目标点不超过基础裁剪区域短边的 22%，就会吸附并锁定。

`GameScreen` 按需加载 Konva 工作区。画布分为底板、静止碎片和活动碎片三层。拖动期间由 Konva 更新活动层，放下时再向 Zustand 提交位置。计时显示单独刷新，画布无需随计时重绘。

## 本地存档

应用只保留最近一局。IndexedDB 数据库名为 `pic-to-puzzle`，对象仓库为 `games`。`latest` 包含工作图 PNG、网格和碎片状态、累计用时及移动次数。`latest-revision` 用于比较写入或删除前的存档修订号。数据库可从版本 1 升级到版本 2，存档记录的 `version` 仍为 1。缩放、平移和辅助显示设置属于当前页面的状态。

常规更新约 700 毫秒后合并写入。暂停、完成、切到后台或离开页面时，应用会尝试提交待保存的进度。首次拿起碎片开始计时，恢复未完成的存档时会先显示暂停界面。普通写入失败可在游戏页重试。检测到其他标签页已更新或删除存档时，当前页会停止写入，可通过「重新读取存档」恢复。

浏览器按源（协议、主机和端口）隔离 IndexedDB。同一源的不同子目录共享存档，开发服务器与不同端口上的预览各有自己的存档。清除站点数据会删除存档，隐私模式可能限制或清理存储，关闭页面时尚未完成的异步写入也可能丢失。

## 检查与测试

```sh
npm run lint
npm run typecheck
npm test
```

`lint` 用 Oxlint 检查 `src/`，`typecheck` 运行 TypeScript 项目检查，`npm test` 用 Vitest 检查网格、碎片几何、移动规则、存档校验和保存队列。

首次运行浏览器测试时，先安装 Playwright 使用的 Chromium，再运行端到端测试。

```sh
npx playwright install chromium
npm run test:e2e
```

`test:e2e` 先构建生产版，再通过 Playwright 启动本地测试服务器，使用 `127.0.0.1:4173`，因此运行前请释放该端口。测试在 Canvas 中生成导入图片，覆盖导入、鼠标和键盘操作、模拟单指触摸、存档恢复及子目录离线加载。截图和失败追踪写入 `test-results/`。真实触屏设备和其他浏览器需单独验证。

GitHub Actions 的 [Frontend checks](.github/workflows/checks.yml) 通过 `workflow_dispatch` 手动触发，在 Ubuntu 上使用 Node.js 24 执行上述检查和端到端测试，失败时上传 Playwright 产物。

## 构建、部署与离线验证

```sh
npm run build
npm run preview
```

将 `dist/` 的完整内容部署到 HTTPS 静态站点。构建使用相对资源路径，可部署到域名根路径或子目录，例如 `/workshop/`。子目录入口应保留末尾的 `/`，也可直接访问 `/workshop/index.html`。让 `sw.js` 以 JavaScript MIME 类型返回并允许重新验证，例如使用 `Cache-Control: no-cache`。带哈希的 `assets/` 文件可以使用长期缓存。本地可通过 `localhost` 或 `127.0.0.1` 预览，直接打开本地 HTML 文件无法验证离线功能。

站点图标输出到 `dist/media/favicon.svg`，内置图片以原文件名输出到 `dist/media/puzzles/`。请为 `media/` 下的文件启用 HTTP 缓存重新验证，例如使用 `Cache-Control: no-cache`。替换同名图片后，重新构建并部署完整的 `dist/`，让 Service Worker 按新内容更新离线缓存。

生产构建会预缓存首页、样式、脚本和内置图片，包括首次进入游戏时才加载的画布模块。缓存按部署作用域和构建内容区分。新版本完成预缓存后，会等旧版页面关闭再接管，并清理同一作用域的旧缓存。游玩所用的图片随存档保存到 IndexedDB。

验证离线功能时，先联网打开生产版首页，等页面显示「离线资源已就绪」，再断开网络并刷新。随后选择内置图片或导入本机图片并开局，即可验证画布也能首次离线加载。
