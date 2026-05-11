# Radixzinc · RAG 文档问答引擎

> 基于 Next.js 的 RAG（检索增强生成）文档问答应用。
> 支持 PDF、Word、Markdown、TXT 及图片上传，通过语义检索与多模态上下文组装实现对话式文档问答。
> 聊天检索链路使用 **LangGraph 状态机** 编排「嵌入 → 查询 → 邻居扩展 → 六信号重排序 → 空缺填补 → 上下文组装」，流式回复后通过多阶段图片引用恢复将 `图X.Y` 自动替换为内联图片。

<p>
  <img alt="Next.js" src="https://img.shields.io/badge/Next.js-16.1-000000?logo=next.js&logoColor=white">
  <img alt="React" src="https://img.shields.io/badge/React-19.2-61DAFB?logo=react&logoColor=white">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white">
  <img alt="Tailwind" src="https://img.shields.io/badge/Tailwind-4.2-06B6D4?logo=tailwindcss&logoColor=white">
  <img alt="LangGraph" src="https://img.shields.io/badge/LangGraph-1.3-1C3C3C">
  <img alt="Pinecone" src="https://img.shields.io/badge/Pinecone-7.2-635BFF">
  <img alt="Supabase" src="https://img.shields.io/badge/Supabase-2.103-3ECF8E?logo=supabase&logoColor=white">
  <img alt="License" src="https://img.shields.io/badge/license-MIT-green">
</p>

---

## 目录

- [项目简介](#项目简介)
- [核心架构：双链路流水线](#核心架构双链路流水线)
- [功能特性](#功能特性)
- [技术栈](#技术栈)
- [项目结构](#项目结构)
- [快速开始](#快速开始)
- [环境变量](#环境变量)
- [开发指南](#开发指南)
- [API 路由概览](#api-路由概览)
- [核心使用流程](#核心使用流程)
- [故障排查 / FAQ](#故障排查--faq)
- [许可证](#许可证)

---

## 项目简介

Radixzinc 把「上传任意文档 → 语义检索 → 流式问答」拆分为两条独立但共享存储的流水线：

- **Ingestion（文档摄入）**：上传 → 解析（MinerU/mammoth）→ 分块 → 嵌入（Bailian）→ 存入 Pinecone，使文档变为可检索状态
- **Chat（对话问答）**：用户提问 → LangGraph 状态机编排检索与上下文组装 → OpenAI 兼容 LLM 流式回复 → 多阶段图片引用恢复

价值主张：**让 RAG 的检索与上下文组装环节具备显式状态机编排能力（LangGraph），而不是把整条链路塞进一个黑盒路由；同时通过六信号重排序与图片引用恢复，在中文文档场景下实现高准确度的多模态问答**。

---

## 核心架构：双链路流水线

端到端流程由 **Ingestion** 和 **Chat** 两条大流水线组成，共享 Supabase Storage 与 Pinecone。

### Ingestion 流水线（上传 → 可检索分块）

```text
        ┌──────────────────────┐
        │   用户上传文件        │  PDF / DOCX / MD / TXT
        └──────────┬───────────┘
                   ▼
        ┌──────────────────────┐
        │  POST /api/upload    │  流式写入 Supabase Storage
        └──────────┬───────────┘
                   ▼
        ┌──────────────────────┐
        │   documents 表       │  状态 = parsing
        └──────────┬───────────┘
                   ▼
        ┌──────────────────────┐
        │  POST /api/documents │  触发解析
        │     /[id]/parse      │
        └──────────┬───────────┘
                   ▼
        ┌──────────────────────┐
        │   解析器分发          │
        │  PDF → MinerU REST   │  轮询 200 次
        │  DOC → mammoth       │
        │  MD/TXT → 直通       │
        └──────────┬───────────┘
                   ▼
        ┌──────────────────────┐
        │   分块 (chunker)     │  标题感知, ~1500 字符,
        │                      │  列表感知, 图片+标题配对
        └──────────┬───────────┘
                   ▼
        ┌──────────────────────┐
        │   嵌入 (Bailian)     │  批量 20 条, 间隔 800ms
        └──────────┬───────────┘
                   ▼
        ┌──────────────────────┐
        │   Upsert Pinecone    │  id = {docId}_{chunkIndex}
        └──────────┬───────────┘
                   ▼
        ┌──────────────────────┐
        │   状态 = ready       │  可开始对话
        └──────────────────────┘
```

### Chat 流水线（LangGraph 状态机编排）

Sprint 5（2026-05）将检索 + 上下文组装提取为 LangGraph 状态机。`app/api/chat/route.ts` 仍负责鉴权、意图检测、系统提示词、OpenAI 流式传输、图片引用恢复与 Supabase 持久化；`lib/langchain/graphs/chat_graph.ts` 负责检索与上下文组装链。

#### 工作流状态定义

`runChatGraph` 使用 LangGraph `StateGraph` 建模以下三节点工作流：

```text
ChatState:
  question          → 用户原始问题
  documentId        → 目标文档 ID
  intent            → 查询意图（normal / enumeration）
  embedding         → 问题嵌入向量
  retrievedChunks   → Pinecone 初始检索结果
  expandedChunks    → 邻居窗口扩展后结果
  rerankedChunks    → 六信号重排序后结果
  filledChunks      → 空缺填补 + 去重后结果
  contextText       → 最终组装上下文
  imageCandidates   → 候选图片列表
  metadata          → 文档级元数据
```

#### 工作流节点编排

```text
        ┌──────────────────────┐
        │     retrieve         │  嵌入 → Pinecone 查询 → 邻居扩展
        │                      │  → 六信号重排序
        └──────────┬───────────┘
                   ▼
        ┌──────────────────────┐
        │     fill_gaps        │  枚举查询空缺填补 + 去重
        │   (enumeration only) │
        └──────────┬───────────┘
                   ▼
        ┌──────────────────────┐
        │   assemble_context   │  知识图增强 + 图片候选选择
        └──────────┬───────────┘
                   ▼
                  END
```

#### 六信号重排序（Six-Signal Reranking）

`lib/reranking/index.ts` 对检索结果进行多维度重排序：

1. **向量相似度** — Pinecone 原始余弦相似度
2. **关键词匹配** — 问题关键词在 chunk 中的命中密度
3. **标题层级** — 与问题相关的标题结构加分
4. **位置偏置** — 文档前部内容适度加权
5. **邻居连贯性** — 窗口内 chunk 的语义连贯度
6. **知识图关联** — 与已识别实体的图关系强度

#### 图片引用恢复（Post-Stream Image Resolution）

流式回复结束后，多阶段解析器将 LLM 输出的 `图X.Y` / `表X.Y` 占位符替换为内联图片：

```text
LLM 原始输出
    ↓
lib/chat/imageReferences.ts          → 正则提取引用标记
    ↓
lib/chat/contentListCatalog.ts       → content_list 结构匹配
    ↓
lib/chat/orphanImageRecovery.ts      → 孤儿图片恢复
    ↓
image{Layout,Title,Size}Signature.ts → 宽度/标题/分隔符签名匹配
    ↓
metadata 暴力扫描                    → 兜底匹配
    ↓
SSE content_replace 事件              → 前端热替换内联图片
```

#### 意图检测与动态召回

`lib/chat/queryIntent.ts` 通过正则/关键词判断查询意图：

- **Normal**（默认）：`topK = 30`，标准语义检索
- **Enumeration**（"列出全部" / "有哪些"）：`topK = 80`，宽召回 + 空缺填补

#### 错误处理与 Shadow 模式

- **Feature flag**：`USE_LANGCHAIN_PIPELINE` 默认 `true`（纯 LangGraph 路径）；设为 `false` 时启动 Shadow 模式，legacy 与 graph 并行运行并记录 `[shadow]` diff，便于回归验证
- **节点级容错**：每个 graph 节点包裹 try-catch，失败时记录可恢复错误，保留完整上下文
- **LangSmith 追踪**：`LANGCHAIN_TRACING_V2=true` 时自动上报，runName=`chat-graph`，tags 含 `intent:<...>` 与 `documentId`

---

## 功能特性

### 文档摄入

| 能力 | 说明 |
|------|------|
| **多格式解析** | PDF（MinerU REST）、Word（mammoth）、Markdown / TXT（直通） |
| **智能分块** | 标题感知、~1500 字符段落、列表感知拆分、图片+标题配对 |
| **多模态嵌入** | Bailian 全模态向量模型（默认 `tongyi-embedding-vision-flash-2026-03-06`，维度 768） |
| **云原生存储** | 原始文件与解析结果全部存入 Supabase Storage，无服务器原生 |

### 对话问答

| 能力 | 说明 |
|------|------|
| **LangGraph 编排** | `runChatGraph` 三节点状态机：retrieve → fill_gaps → assemble_context |
| **六信号重排序** | 向量相似度 + 关键词 + 标题 + 位置 + 邻居连贯性 + 知识图关联 |
| **动态召回** | 根据意图自动切换 `topK=30`（标准）或 `topK=80`（枚举） |
| **图片引用恢复** | 流式回复后多阶段解析 `图X.Y` / `表X.Y` 为内联 `![](url)` |
| **会话管理** | 每份文档支持多会话，消息软删除，历史持久化至 Supabase |

### 其他

- 基于会话的文档库管理（`documents` / `chat_sessions` / `chat_messages` 三表）
- 软删除机制（`is_deleted`），显式清理 Storage / Pinecone
- 端到端验证脚本（`smoke:retriever`、`eval:chat`）
- 响应式 UI（Tailwind CSS 4 + shadcn/ui + Framer Motion）

---

## 技术栈

> 表中所列均为代码中**实际 import 并在运行链路上启用**的依赖。

| 分类 | 选型 |
|------|------|
| **工作流引擎** | LangGraph (`@langchain/langgraph` 1.3.0) — 聊天检索与上下文组装状态机 |
| **前端框架** | Next.js 16.1 (App Router) · React 19.2 · TypeScript 5.9 |
| **UI 组件** | shadcn/ui · Radix UI (`@base-ui/react`) · `lucide-react` 图标 |
| **样式** | Tailwind CSS 4.2 · `tailwind-merge` · `tw-animate-css` |
| **状态管理** | React Hooks + Server Actions（无额外全局状态库） |
| **AI 接入** | OpenAI SDK (`openai` 4.104) — 强制 `maxRetries:0` + 10s 超时；SSE 手写 |
| **嵌入模型** | 阿里云 Bailian 全模态向量模型（`tongyi-embedding-vision-flash-2026-03-06`） |
| **向量数据库** | Pinecone (`@pinecone-database/pinecone` 7.2) — 双 namespace：`default`（chunks）、`entities`（知识图） |
| **文档解析** | MinerU REST API（PDF）· `mammoth`（DOC/DOCX） |
| **存储与数据库** | Supabase (Storage + PostgreSQL) · Drizzle ORM 0.45 |
| **LangChain 生态** | `@langchain/core` 1.1 · `@langchain/openai` 1.4 · `@langchain/pinecone` 1.0 · `@langchain/community` 1.1 |
| **追踪** | LangSmith (`langsmith` 0.6) — 可选开启 |
| **测试** | Vitest 4 · `@vitest/coverage-v8` |

---

## 项目结构

```
frontend/doc-rag-flow/
├── app/                                    # Next.js App Router
│   ├── api/                                # API 路由
│   │   ├── chat/route.ts                   # 聊天主路由（鉴权/流式/图片恢复/持久化）
│   │   ├── documents/route.ts              # 文档列表/创建
│   │   ├── documents/[id]/route.ts         # 单文档 CRUD
│   │   ├── documents/[id]/parse/route.ts   # 触发解析
│   │   ├── documents/[id]/status/route.ts  # 解析状态轮询
│   │   ├── documents/[id]/sessions/route.ts# 文档会话列表
│   │   ├── extracted/.../route.ts          # 图片提取代理
│   │   ├── files/.../route.ts              # 文件代理路由
│   │   ├── sessions/[sessionId]/route.ts   # 会话管理
│   │   ├── sessions/[sessionId]/messages/route.ts # 消息历史
│   │   └── upload/route.ts                 # 文件上传
│   ├── auth/callback/route.ts              # OAuth 回调
│   ├── chat/page.tsx                       # 聊天页面
│   ├── library/page.tsx                    # 文档库
│   ├── login/page.tsx                      # 登录
│   ├── register/page.tsx                   # 注册
│   ├── reset-password/page.tsx             # 重置密码
│   ├── upload/page.tsx                     # 上传页面
│   ├── page.tsx                            # 首页
│   └── layout.tsx                          # 根布局
│
├── components/
│   ├── chat/                               # 聊天相关组件
│   └── ui/                                 # shadcn/ui 组件库
│
├── lib/
│   ├── api/                                # 外部服务直接客户端
│   │   ├── chunker.ts                      # 文档分块
│   │   ├── embedding.ts                    # Bailian 嵌入
│   │   ├── llm.ts                          # OpenAI SDK 封装
│   │   ├── mineru.ts                       # MinerU REST 客户端
│   │   ├── parser.ts                       # 摄入编排器（实际运行时入口）
│   │   ├── pinecone.ts                     # Pinecone 客户端（自带重试）
│   │   ├── types.ts                        # PineconeMetadata 等类型
│   │   └── vision.ts                       # 表格图片 → 标题
│   ├── chat/                               # 聊天专用工具（图片引用恢复核心）
│   │   ├── imageReferences.ts              # 引用标记提取
│   │   ├── contentListCatalog.ts           # content_list 结构匹配
│   │   ├── orphanImageRecovery.ts          # 孤儿图片恢复
│   │   ├── imageLayoutSignature.ts         # 布局签名
│   │   ├── imageTitleSignature.ts          # 标题签名
│   │   ├── imageSize.ts                    # 尺寸签名
│   │   └── queryIntent.ts                  # 查询意图分类
│   ├── db/
│   │   └── schema.ts                       # Drizzle 三表定义
│   ├── graph/
│   │   └── index.ts                        # 内存知识图（reranker 用）
│   ├── langchain/                          # LangChain 抽象层
│   │   ├── graphs/
│   │   │   └── chat_graph.ts               # runChatGraph 状态机
│   │   ├── loaders/                        # BaseDocumentLoader 适配器
│   │   ├── pipelines/
│   │   │   └── ingest.ts                   # LangChain 摄入管道
│   │   ├── retrievers/
│   │   │   └── document_retriever.ts       # Pinecone+rerank 包装器
│   │   └── vectorstores/                   # 向量存储适配
│   ├── reranking/
│   │   └── index.ts                        # 六信号重排序 + 空缺填补 + 去重
│   ├── supabase/
│   │   ├── client.ts                       # 浏览器端 Supabase
│   │   ├── server.ts                       # 服务端 Supabase（SSR）
│   │   ├── storage.ts                      # Storage 操作
│   │   └── repositories/                   # 按表仓库
│   ├── auth/server.ts                      # 服务端鉴权
│   └── env.ts                              # zod 验证的环境变量对象
│
├── scripts/
│   ├── smoke-langchain-retriever.ts        # 检索器冒烟测试
│   ├── eval-chat.ts                        # 聊天端到端评估
│   └── setup-supabase.cjs                  # 一键初始化（bucket + 表）
│
├── supabase/migrations/                    # Drizzle 迁移文件
├── public/                                 # 静态资源
├── package.json
├── .env.example
└── README.md
```

---

## 快速开始

### 环境要求

- **Node.js** >= 18
- **npm**
- 以下外部服务账号：
  - MinerU API Token（PDF 解析）
  - 阿里云 Bailian API Key（嵌入）
  - Pinecone 账号（向量数据库）
  - OpenAI 兼容 LLM API Key
  - Supabase 项目（Storage + PostgreSQL）

### 安装与运行

```bash
# 1. 进入项目目录
cd frontend/doc-rag-flow

# 2. 安装依赖
npm install

# 3. 配置环境变量
cp .env.example .env.local
# 编辑 .env.local，填入所有必填项（见下方「环境变量」章节）

# 4. 应用数据库迁移
npx drizzle-kit push

# 5. 初始化 Supabase Storage（可选，也可手动创建）
node scripts/setup-supabase.cjs

# 6. 启动开发服务器
npm run dev
```

应用将在 [http://localhost:3011](http://localhost:3011) 可用。

### 构建与预览

```bash
npm run build          # 生产构建
npm run start          # 启动生产服务器
```

### npm scripts 一览

| 命令 | 说明 |
|------|------|
| `npm run dev` | 启动开发服务器（Turbopack，端口 3011） |
| `npm run build` | 生产构建 |
| `npm run start` | 启动生产服务器 |
| `npm run typecheck` | TypeScript 类型检查（`tsc --noEmit`） |
| `npm run lint` | ESLint 代码检查 |
| `npm run format` | Prettier 格式化（`**/*.{ts,tsx}`） |
| `npm test` | Vitest 单测（一次性） |
| `npm run test:watch` | Vitest watch 模式 |
| `npm run test:coverage` | Vitest 覆盖率报告 |
| `npm run test:legacy` | 旧版 `tsx --test` 套件 |
| `npm run smoke:retriever` | 检索器冒烟测试（需 `.env.local`） |
| `npm run eval:chat` | 聊天端到端评估（需 `.env.local`） |

---

## 环境变量

在项目根目录创建 `.env.local`，按需填入。**以下所有「必填」项均为服务端启动所必需**。

### 必填

```bash
# === MinerU（PDF 解析）===
MINERU_API_TOKEN=                    # PDF 解析服务 Token
MINERU_API_URL=https://mineru.net/api/v4

# === Bailian（嵌入模型）===
BAILIAN_API_KEY=                     # 阿里云 Bailian API Key
BAILIAN_EMBEDDING_MODEL=tongyi-embedding-vision-flash-2026-03-06
BAILIAN_EMBEDDING_DIMENSION=768      # 必须与模型实际维度一致

# === Pinecone（向量数据库）===
PINECONE_API_KEY=
PINECONE_INDEX_NAME=                 # 新建时 dimension 须与 EMBEDDING_DIMENSION 一致

# === LLM（OpenAI 兼容协议）===
LLM_API_KEY=
LLM_BASE_URL=https://api.openai.com/v1
LLM_MODEL=gpt-4o
```

### 选填（常用）

```bash
# === 应用基础 ===
NEXT_PUBLIC_APP_URL=http://localhost:3011

# === Pinecone 高级 ===
PINECONE_NAMESPACE=default           # chunks 命名空间（默认 default）
PINECONE_CLOUD=aws
PINECONE_REGION=us-east-1

# === Supabase（文档存储 + 数据库 + Auth）===
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=           # 服务端专用，严禁暴露到浏览器
SUPABASE_STORAGE_BUCKET=documents
SUPABASE_Database_URL=               # Drizzle 迁移用 PostgreSQL 连接串

# === LangChain 功能开关 ===
USE_LANGCHAIN_PIPELINE=true          # 聊天是否使用 LangGraph（默认 true）
USE_LANGCHAIN_INGEST=false           # 摄入是否使用 LangChain 管道（默认 false）

# === LangSmith 追踪（可选）===
LANGCHAIN_TRACING_V2=false
LANGCHAIN_API_KEY=
LANGCHAIN_PROJECT=doc-rag-flow
LANGCHAIN_ENDPOINT=https://api.smith.langchain.com
```

> **安全提示**：`SUPABASE_SERVICE_ROLE_KEY` **严禁**暴露到浏览器端，仅用于服务端 API 路由。`lib/supabase/server.ts` 不可被客户端组件引用。

---

## 开发指南

### 测试

```bash
npm test               # 运行全部 Vitest 单测（~10 文件 / 51 测试）
npm run test:watch     # 实时监听
npm run test:coverage  # 覆盖率报告
npm run test:legacy    # 旧版 tsx 测试套件
```

### Lint & 类型检查

```bash
npm run lint           # ESLint（eslint-config-next）
npm run typecheck      # 全量 TypeScript 类型检查
npm run format         # Prettier 格式化
```

### 验证脚本

```bash
# 检索器冒烟测试：对比 legacy vs LangChain retriever 的 top-15 chunkIndex 重叠率
# 目标 >= 80%，需 .env.local
npm run smoke:retriever

# 聊天端到端评估：驱动 runChatGraph 并断言上下文覆盖度
# 支持 --compare-legacy 对比 legacy 路径
npm run eval:chat
```

### 调试 LangGraph 工作流

- **LangSmith**：设置 `LANGCHAIN_TRACING_V2=true`，在 LangSmith 控制台查看 `runName="chat-graph"` 的 trace
- **Shadow 模式**：设置 `USE_LANGCHAIN_PIPELINE=false`，legacy 与 graph 并行运行，服务端日志输出 `[shadow]` diff
- **状态检查**：`app/api/documents/[id]/status/route.ts` 返回解析状态轮询

---

## API 路由概览

| 路由 | 方法 | 说明 |
|------|------|------|
| `/api/upload` | POST | 文件上传，流式写入 Supabase Storage |
| `/api/documents` | GET / POST | 文档列表 / 创建 |
| `/api/documents/[id]` | GET / DELETE | 单文档查询 / 删除（含 Storage + Pinecone 清理） |
| `/api/documents/[id]/parse` | POST | 触发文档解析（MinerU / mammoth） |
| `/api/documents/[id]/status` | GET | 解析状态轮询 |
| `/api/documents/[id]/sessions` | GET / POST | 文档会话列表 / 创建 |
| `/api/sessions/[sessionId]` | GET / DELETE | 会话查询 / 删除 |
| `/api/sessions/[sessionId]/messages` | GET / POST | 消息历史 / 发送消息 |
| `/api/chat` | POST | 聊天主路由（SSE 流式回复） |
| `/api/files/[documentId]/[...filePath]` | GET | 文件代理（Supabase Storage 文件） |
| `/api/extracted/[documentId]/images/[...path]` | GET | 图片提取代理 |
| `/auth/callback` | GET | OAuth 回调处理 |

---

## 核心使用流程

1. **上传文档**：在 `/upload` 页面上传 PDF / Word / Markdown / TXT，文件流式写入 Supabase Storage，`documents` 表状态变为 `parsing`
2. **等待解析完成**：前端轮询 `/api/documents/[id]/status`，MinerU（PDF）或 mammoth（Word）解析完成后状态变为 `ready`
3. **创建会话**：在文档库点击文档进入 `/chat`，自动创建 `chat_session`
4. **提问**：输入问题，后端通过 `runChatGraph` 执行检索与上下文组装
5. **流式回复**：SSE 逐字返回 LLM 输出，前端实时渲染 Markdown
6. **图片恢复**：流结束后，后端多阶段解析 `图X.Y` / `表X.Y`，通过 `content_replace` SSE 事件热替换为内联图片
7. **持久化**：用户消息与 AI 回复写入 `chat_messages` 表

---

## 故障排查 / FAQ

<details>
<summary><b>Q1：Pinecone upsert 报错 / 查询失败？</b></summary>

请检查：
1. `PINECONE_INDEX_NAME` 对应的 Index 的 `dimension` 是否与 `BAILIAN_EMBEDDING_DIMENSION` 一致（默认 768）
2. `PINECONE_API_KEY` 是否有效
3. 是否混淆了 `default` 和 `entities` 两个 namespace

</details>

<details>
<summary><b>Q2：MinerU 解析长时间未完成或失败？</b></summary>

MinerU 轮询是 fire-and-forget 的，在 serverless 冷启动时 poll 可能中断。不要假设解析完成是持久的——请通过 `/api/documents/[id]/status` 重新检查 `documents.status`。如持续失败，检查 `MINERU_API_TOKEN` 与网络连通性。

</details>

<details>
<summary><b>Q3：聊天回复中没有出现图片 / 图片引用未恢复？</b></summary>

图片引用恢复是流结束后的后置阶段。请确认：
1. 文档是 PDF 且 MinerU 成功提取了图片（`parsed/images/` 存在）
2. Storage bucket 对 `parsed/images/*` 是 public-read
3. LLM 确实在回复中输出了 `图X.Y` 或 `表X.Y` 格式的引用

</details>

<details>
<summary><b>Q4：如何验证 LangGraph 检索路径是否正确工作？</b></summary>

运行验证脚本：
```bash
npm run smoke:retriever    # 检索器冒烟测试（top-15 重叠率 >= 80%）
npm run eval:chat          # 端到端评估
```

如需对比 legacy 路径，运行：
```bash
npx tsx --env-file=.env.local scripts/eval-chat.ts --compare-legacy
```

</details>

<details>
<summary><b>Q5：多轮对话历史为什么没有生效？</b></summary>

当前实现中，历史消息在 DB 层已持久化（`chat_messages` 表），但 prompt 构建阶段仅保留最后一条用户消息（`route.ts`）。如需启用多轮记忆，需在 prompt 构建环节注入历史消息上下文。

</details>

<details>
<summary><b>Q6：修改了 lib/parser/ 或 lib/processors/ 为什么没有效果？</b></summary>

`lib/parser/`、`lib/processors/`、`lib/context/`、`lib/resilience/` 是已编写但未接入运行时的抽象层。实际摄入入口是 `lib/api/parser.ts`，聊天入口是 `app/api/chat/route.ts`。如需启用，需手动修改对应路由的 import 链。

</details>

---

## 许可证

本项目基于 [MIT License](./LICENSE) 开源。

```
Copyright (c) 2026 Radixzinc contributors
```
