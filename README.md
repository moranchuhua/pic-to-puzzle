# 拼图工坊 · PIC TO PUZZLE

pic-to-puzzle 是一个浏览器拼图游戏。支持导入不超过 60 MiB 和 4000 万像素的 JPG、PNG 或 WebP。浏览器等比生成最多 1800 像素长边的 PNG 工作图。可以按图片比例选用五档预设，或指定行列数，生成 2–400 块凹凸拼图。

桌面支持滚轮缩放、空白拖动和空格拖动。聚焦工作区后，也可用方向键选块，Enter 拿起或放下，拿起后用方向键移动，Shift 加速，Esc 取消。小屏幕使用辅助工具抽屉，支持单指拖动碎片和工作区。参考底图、透明度和凹凸轮廓可分别调整。所有图片处理和存档都在浏览器内完成。

## 安装和运行

推荐使用 Node.js 24 和 npm。最低要求为 Node.js 22.12。

```sh
npm ci
npm run dev
```

打开 Vite 输出的本地地址。开发模式下 Service Worker 不注册。验证生产版时，使用预览命令输出的地址。

```sh
npm run lint
npm run typecheck
npm test
npm run build
npm run preview
```

浏览器测试使用生产构建、Chromium 和由本地 Canvas 生成的图片。首次运行可先安装测试浏览器。

```sh
npx playwright install chromium
npm run test:e2e
```

Playwright 会在 `127.0.0.1:4173` 启动测试服务器，截图和失败追踪保存在 `test-results/`。测试模拟单指触摸。物理平板和其他浏览器需要单独验证。

## 目录与实现

| 文件 | 职责 |
| --- | --- |
| `src/App.tsx`、`src/App.module.css` | 应用页眉、页面切换、图片导入、存档和开局流程 |
| `src/home/` | 首页、图片拖拽区和最近一局入口 |
| `src/game/GameScreen.tsx`、`src/game/GameScreen.module.css` | 游戏界面、辅助工具和结算 |
| `src/game/SettingsDialog.tsx`、`src/game/SettingsDialog.module.css` | 难度选择和自定义行列 |
| `src/image.ts` | 格式检测、解码、等比缩放和 PNG 编码 |
| `src/game.ts`、`src/jigsaw.ts` | 行列推荐、整数网格、共享曲线、散放与吸附 |
| `src/game/Board.tsx`、`src/game/Board.module.css` | 按需加载的 Konva 画布、分层绘制和视图操作 |
| `src/shared/` | 共用弹窗、界面样式和图片 URL 管理 |
| `src/store.ts`、`src/persistence.ts` | Zustand 游戏状态、计时和 IndexedDB 存档 |
| `src/offline.ts`、`vite.config.ts` | Service Worker 注册和构建时预缓存清单 |
| `src/*.test.ts`、`tests/game.spec.ts` | 算法、存档与浏览器流程测试 |

相邻碎片以相反方向描绘同一组贝塞尔曲线。碎片的可见区域和命中区域使用相同路径，凸起从共享工作图直接采样。松手时，以该碎片基础短边的 22% 为吸附距离，只检查自己的目标点。

Konva 的底板、静止碎片和活跃碎片分别使用独立图层。拖动开始时把节点移入活动层，松手后移回并提交状态。拖动过程由 Konva 更新节点，计时显示独立订阅计时状态。

## 存档

IndexedDB 数据库 `pic-to-puzzle` 会从版本 1 升级到版本 2，保留已有存档。对象仓库 `games` 中的 `latest` 保存最近一局，`latest-revision` 用于检测标签页之间的冲突。存档记录继续使用版本 1，包含工作图 PNG Blob、文件名、尺寸、难度、行列、每块碎片的基础裁剪区域、目标、当前位置、层级、锁定状态，以及累计用时、移动次数和计时启动标记。临时图片 URL、解码对象、视图和辅助工具设置只保留在当前页面。

状态更新约 700 ms 后合并写入。暂停、完成、隐藏页面和 `pagehide` 会尝试补存。暂时写入失败时，可在游戏页重试。另一标签页更新或删除存档后，过期会话会停止写入，可选择重新读取存档。重新打开后，从首页选择“继续游戏”，未完成的拼图会以暂停状态恢复。

浏览器按 origin 隔离 IndexedDB。协议、主机或端口变化时会使用不同的存储，同一 origin 的不同子目录共享存档。隐私模式可能限制存储或在会话结束时清除存档。用户清除站点数据或浏览器回收存储时，也可能丢失存档。强制退出、进程崩溃或系统终止时，最后一笔异步写入可能来不及完成。

## 离线和静态部署

运行 `npm run build`，将 `dist/` 的完整内容放在 HTTPS 静态服务器的根路径或子目录。子目录入口需要带尾随斜杠，如 `/workshop/`，或直接使用 `/workshop/index.html`。确保 `sw.js` 返回 JavaScript 类型，并允许浏览器重新验证该文件。可以为带哈希的 `assets/` 文件设置长期缓存。开发与本地预览支持 localhost 或 127.0.0.1。使用浏览器直接打开 HTML 文件无法启用离线流程。

生产构建用部署作用域和内容哈希命名缓存。当前版本完整预缓存后才进入激活流程，预缓存包含首页、样式、入口和画布模块。新版本等待旧页面关闭后激活，并清理相同作用域的旧版缓存。再次访问时，可用缓存优先响应已知资源，离线导航回退到缓存首页。用户图片只写入 IndexedDB。

首页显示“离线资源已就绪”后，可以断开网络并刷新，再导入图片。首次打开新地址仍需要联网，浏览器清除站点数据后需要重新缓存。
