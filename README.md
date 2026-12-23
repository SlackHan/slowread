# Slow Reading

极简桌面端英译中精读工具。遵循 **Less is More** 原则，结合 Material Design 3 的圆润克制与纸质精装书的阅读排版，让你一次只专注眼前的一句话。

## 快速开始

### 方式一：双击直接打开（推荐日常使用）

直接双击项目根目录的 `SlowReading.vbs`（也可以右键它 →「发送到」→「桌面快捷方式」放到桌面）：
- 无命令行黑框，自动在后台启动本地存档服务
- 自动打开无地址栏的纯净独立 App 窗口（`http://127.0.0.1:4173/`）
- 关掉窗口约 8 秒后，后台服务自动退出，不留常驻进程

> 如果以后修改了源码，跑一次 `npm run build` 更新打包产物即可。

### 方式二：命令行开发与构建

```powershell
# 安装依赖
npm install

# 准备本地离线英汉词库（首次使用执行一次，约 53 MB，保存至 data/dict/）
npm run setup:dict

# 开发模式启动（热更新 + 本地存档服务同端口运行）
npm run dev
```

开发模式打开 `http://127.0.0.1:5173/`。

```powershell
# 运行全部单元测试与接口测试
npm test

# 构建生产产物
npm run build

# 启动独立桌面 App 窗口（等同双击 SlowReading.vbs）
npm run app
```

## 日常使用

- **开始翻译**：点击任意英文句子，卡片轻浮托起后直接打字；再次点击同一句或点击空白处收起。
- **离线查词**：按住 `Alt`（macOS 为 `Option`）单击任意英文单词，或直接拖选 1 至 3 个词，上方/下方即会浮现极简释义纸签（基于本地离线 ECDICT 词库，含音标、原形还原与精简释义；输入译文时无需丢焦点）；按 `Esc` 优先收起查词浮层，再按一次收起当前句。
- **键盘心流**：`Enter` / `Tab` 切下一句（已做中文输入法防误触）、`Shift+Tab` 上一句、`Shift+Enter` 换行、`Esc` 退出聚光、`Ctrl/Cmd+K` 快速打开/关闭文章库。
- **句子微调**：当前句激活后，可点安静的 `合并` / `拆分`（或 `Alt/Option+M` 合并、`Alt/Option+S` 进入拆分后再点英文切分位置）。合并仅限同一自然段内的相邻句；拆分会保留原译文在左句。调整前会先落盘未保存译文，刷新后结构与译文仍在。
- **回译复习**：文章至少译完一句后，顶栏会出现安静的 `回译`。进入后英文原文默认隐藏，只留下你的中文译文；点句子后用英文回译。需要对照时点 `对照原文` 或按 `Alt/Option+R`。未译句子会变淡，并在切句时跳过。
- **导入文章**：点击左上角 `Slow Reading`（或按 `Ctrl/Cmd+K`）打开文章库与导入浮层，或直接将 `.txt` / `.md` / `.markdown` 文件拖入页面（自动清理 YAML frontmatter、分隔线与标题井号）。
- **从 GitHub 文章库导入**：在文章库切换到 `文库`，填写仓库（默认 `SlackHan/slowread-library`）和仅含 Contents 只读权限的 Fine-grained PAT。Token 只保存在本机 `data/github-library.json`。拉取清单后可按「考研真题 / 外刊」勾选导入；预置中文存为只读参考译文（不污染你的 `0 / N` 翻译进度），可按 `参考` / `Alt+T` 展开核对、在 `常驻` 模式下当双语精读本，或直接进入 `回译` 模式练习。远程更新后可确认覆盖并保留仍匹配的本地译文与回译进度。
- **静默反馈**：底部安静显示自动保存状态（`本地自动保存` / `正在保存…` / `已保存 HH:MM`）；全文译完后自动切换为完成提示与进度圆环对勾。
- **数据存储**：你的所有文章和译文进度均以明文 JSON 实时自动保存在本地 `data/articles/` 目录（已加入 `.gitignore`，不会混入代码版本库）。GitHub 文章库的仓库名与 token 保存在 `data/github-library.json`。首次运行若目录为空，会自动载入内置开始文档 `server/seed/sample.txt`。

## 项目结构

```text
├── AGENTS.md                 # AI 协作规范与项目硬约束（新对话自动加载）
├── docs/
│   ├── design-system.md      # Warm Paper × Paper Lift 视觉与交互规范
│   └── roadmap.md            # 已完成能力与后续演进清单
├── public/favicon.svg        # 随系统明暗配色的应用图标
├── scripts/launch.mjs        # 桌面无框启动脚本（配合 SlowReading.vbs）
├── src/
│   ├── api/                  # 本地 REST API 客户端
│   ├── components/           # TopBar、SegmentedControl、ArticleReader、LibrarySheet、GithubLibraryPanel、ErrorBoundary
│   ├── lib/                  # 英文分句引擎、句子合并/拆分、回译辅助、GitHub 文库辅助与单元测试
│   ├── styles/               # tokens.css 与 global.css
│   └── types/                # 前后端共享类型
├── server/
│   ├── seed/sample.txt       # 内置开始文档
│   ├── storage.ts            # 原子写盘与本地文章存储
│   ├── githubLibrary.ts      # GitHub 文章库只读代理与本地配置
│   ├── apiHandler.ts         # REST 接口路由
│   ├── viteApiPlugin.ts      # Vite 开发/预览中间件
│   └── prodServer.ts         # 独立生产静态 + API 服务
└── data/                     # 本地用户译文存档、词库与 GitHub 文库配置（gitignored）
```
