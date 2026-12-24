# Slow Reading

一个自用的桌面端英译中精读小工具。把英文文章切成句子，在本地安静地逐句翻译、查词和做回译复习。界面尽量少放元素，把空间留给正文。

目前只面向个人在电脑上的本地阅读与练习，不提供账号、云同步或 AI 批改。

## 功能概览

- **逐句翻译**：点击任意英文句子展开输入框，支持「自然段 / 分句流」两种排版、「常驻 / 自动隐藏」两种译文显示方式，以及多套明暗配色。
- **离线查词**：按住 `Alt`（macOS 为 `Option`）单击单词，或划选 1 至 3 个词，可查看本地 ECDICT 词库的音标、原形和简明释义。
- **句子微调**：在同一自然段内可合并相邻句或拆分误切的句子，并支持撤销上次合并或拆分。
- **回译复习**：文章有译文（或带有参考译文）后，顶栏会出现 `回译` 入口。进入后隐藏英文原文，根据中文提示练习回译，需要时可对照原文。
- **导入文章**：支持粘贴文本、上传或直接拖入 `.txt` / `.md` / `.markdown` 文件（导入时会自动清理 frontmatter、分隔线和标题井号）。
- **GitHub 文库（可选）**：可在文章库的 `文库` 标签页配置只读仓库（默认 `SlackHan/slowread-library`）和仅含 Contents 只读权限的 Fine-grained PAT，按需导入文章。预置译文会存为只读参考译文，不计入个人翻译进度。

## 开始使用

环境要求：本地安装 Node.js（离线查词依赖内置的 `node:sqlite`，建议使用 Node 24 及以上版本）。

### 命令行运行

```powershell
npm install

# 可选：构建本地离线英汉词库（下载 ECDICT，约 53 MB，存至 data/dict/）
npm run setup:dict

# 开发模式（热更新 + 本地存档服务）
npm run dev
```

启动后访问 `http://127.0.0.1:5173/`。

### Windows 双击启动

完成 `npm install` 后，日常使用可直接双击根目录的 `SlowReading.vbs`（也可右键创建桌面快捷方式），或运行 `npm run app`：

- 在后台启动本地服务并打开浏览器窗口（`http://127.0.0.1:4173/`；通过 `SlowReading.vbs` 启动时不弹出命令行窗口）
- 源码有改动时会自动重新执行构建
- 关闭窗口约 8 秒后，后台服务自动退出

非 Windows 环境可通过 `npm run build` 后运行 `npm start` 启动本地生产服务。

## 常用快捷键

| 按键 | 作用 |
| --- | --- |
| `Enter` / `Tab` | 切换下一句（已避开中文输入法选词） |
| `Shift+Tab` | 切换上一句 |
| `Shift+Enter` | 在当前译文内换行 |
| `Esc` | 依次收起查词浮层、退出当前句 |
| `Alt/Option+单击` | 查词（也可直接划选 1 至 3 个词） |
| `Alt/Option+T` | 展开或收起参考译文（仅含参考译文的句子） |
| `Alt/Option+R` | 在回译模式下对照或隐藏英文原文 |
| `Alt/Option+M` / `S` / `Z` | 合并相邻句 / 拆分当前句 / 撤销上次合并或拆分 |
| `Ctrl/Cmd+K` | 打开或关闭文章库（也可点击左上角 `Slow Reading`） |

## 本地数据

所有数据都保存在项目目录的 `data/` 下（已在 `.gitignore` 中忽略）：

- `data/articles/`：文章与翻译进度的 JSON 文件（首次启动目录为空时会自动载入 `server/seed/sample.txt`）
- `data/dict/ecdict.db`：离线词库文件（运行 `npm run setup:dict` 后生成）
- `data/github-library.json`：GitHub 文库仓库地址与 Token（仅由本地服务读取，不会返回给浏览器）

页面底部会安静显示当前保存状态（`本地自动保存` / `正在保存…` / `已保存 HH:MM`）。

## 常用命令

- `npm run dev`：启动开发服务
- `npm test`：运行单元测试与接口测试
- `npm run lint`：运行 ESLint 检查
- `npm run typecheck`：运行 TypeScript 类型检查
- `npm run build`：检查类型并构建生产产物
- `npm start`：启动生产静态与 API 服务

## 目录概览

```text
├── AGENTS.md           # 项目约定
├── docs/               # 设计规范与迭代记录
├── scripts/            # 桌面启动与离线词库构建脚本
├── server/             # 本地 REST API、文件存储、离线查词与 GitHub 文库代理
├── src/
│   ├── api/            # 前端接口封装
│   ├── components/     # 顶栏、阅读器、查词浮层、文章库等组件
│   ├── lib/            # 分句、合并拆分、回译、文库与主题工具函数及测试
│   ├── styles/         # 模块化样式与主题变量
│   └── types/          # 共享类型定义
├── SlowReading.vbs     # Windows 启动入口
└── data/               # 本地数据与配置（gitignored）
```

## 说明

这是一个按个人阅读习惯慢慢打磨的小项目，目前主要面向桌面浏览器，移动端适配和部分边界情况可能还不完善。如有问题或建议，欢迎反馈。
