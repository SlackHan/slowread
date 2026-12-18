# Slow Reading

极简桌面端英译中精读工具。遵循 **Less is More** 原则，结合 Material Design 3 的圆润克制与纸质精装书的阅读排版，让你一次只专注眼前的一句话。

## 快速开始

```powershell
# 安装依赖
npm install

# 开发模式启动（前端 + 本地存档服务同端口运行）
npm run dev
```

启动后在浏览器打开 `http://127.0.0.1:5173/`。

```powershell
# 运行全部单元测试与接口测试
npm test

# 构建并独立运行生产版本
npm run build
npm start
```

## 日常使用

- **开始翻译**：点击任意英文句子，卡片轻浮托起后直接打字；再次点击同一句或点击空白处收起。
- **键盘心流**：`Enter` / `Tab` 切下一句（已做中文输入法防误触）、`Shift+Tab` 上一句、`Shift+Enter` 换行、`Esc` 退出聚光。
- **导入文章**：点击左上角 `Slow Reading` 打开文章库与导入浮层，或直接将 `.txt` / `.md` 文件拖入页面。
- **数据存储**：你的所有文章和译文进度均以明文 JSON 实时自动保存在本地 `data/articles/` 目录（已加入 `.gitignore`，不会混入代码版本库）。首次运行若目录为空，会自动载入内置开始文档 `server/seed/sample.txt`。

## 项目结构

```text
├── AGENTS.md                 # AI 协作规范与项目硬约束（新对话自动加载）
├── docs/
│   ├── design-system.md      # Warm Paper × Paper Lift 视觉与交互规范
│   └── roadmap.md            # 已完成能力与后续演进清单
├── src/
│   ├── api/                  # 本地 REST API 客户端
│   ├── components/           # TopBar、ArticleReader、LibrarySheet
│   ├── lib/                  # 英文分句引擎与单元测试
│   ├── styles/               # tokens.css 与 global.css
│   └── types/                # 前后端共享类型
├── server/
│   ├── seed/sample.txt       # 内置开始文档
│   ├── storage.ts            # 原子写盘与本地文章存储
│   ├── apiHandler.ts         # REST 接口路由
│   ├── viteApiPlugin.ts      # Vite 开发/预览中间件
│   └── prodServer.ts         # 独立生产静态 + API 服务
└── data/articles/            # 本地用户译文存档（gitignored）
```
