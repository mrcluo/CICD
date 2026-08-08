# Mini App

Prisma + PostgreSQL + React + Node.js 全栈示例项目，支持 Docker Compose 本地/生产运行，以及 GitHub Actions CI/CD 自动部署到云服务器。

---

## 目录结构

```
mini-app/
├── .github/
│   └── workflows/
│       └── deploy.yml          # CI/CD：push 到 main 后 SSH 触发云服务器部署
│
├── .gitignore                  # Git 忽略规则（node_modules、dist、.env 等）
│
├── docker-compose.yml          # 生产编排：db + api + web 三容器一键启动
├── docker-compose.dev.yml      # 本地开发：仅启动 PostgreSQL，前后端在宿主机跑
├── deploy.sh                   # 云服务器部署脚本（git pull + docker compose rebuild）
│
├── backend/                    # Node.js API 服务
│   ├── .dockerignore           # Docker 构建时忽略 node_modules 等
│   ├── Dockerfile              # 后端镜像：npm install → prisma generate → 启动
│   ├── package.json            # 依赖：express、cors、@prisma/client、prisma
│   ├── package-lock.json       # 锁定依赖版本
│   ├── prisma/
│   │   └── schema.prisma       # 数据模型定义（User 表）及 PostgreSQL 连接配置
│   └── src/
│       └── index.js            # Express 入口：/health、/users CRUD + 初始种子数据
│
└── frontend/                   # React 前端（Vite）
    ├── .dockerignore           # Docker 构建时忽略 node_modules、dist
    ├── Dockerfile              # 多阶段构建：Vite build → Nginx 托管静态文件
    ├── nginx.conf              # Nginx 配置：/ 走 React，/api/* 反代到 api:3000
    ├── index.html              # HTML 入口
    ├── package.json            # 依赖：react、react-dom、vite
    ├── package-lock.json       # 锁定依赖版本
    ├── vite.config.js          # Vite 配置：本地 dev 时 /api 代理到 localhost:3000
    └── src/
        ├── main.jsx            # React 挂载入口
        ├── App.jsx             # 主页面：用户列表展示 + 添加用户
        └── index.css           # 基础样式
```

> 运行时生成、不提交 Git 的目录：`backend/node_modules/`、`frontend/node_modules/`、`frontend/dist/`

---

## 架构说明

```
浏览器
  │
  │  http://服务器IP:80
  ▼
┌─────────────────────────────────────┐
│  web 容器（Nginx + React 静态文件）   │
│  /        → index.html + JS/CSS     │
│  /api/*   → 反向代理                  │
└──────────────┬──────────────────────┘
               │
               ▼
┌─────────────────────────────────────┐
│  api 容器（Express + Prisma）         │
│  GET  /users                        │
│  POST /users                        │
│  GET  /health                       │
└──────────────┬──────────────────────┘
               │  DATABASE_URL
               ▼
┌─────────────────────────────────────┐
│  db 容器（PostgreSQL 16）            │
│  数据持久化：Docker volume pgdata    │
└─────────────────────────────────────┘
```

| 容器  | 技术                       | 端口        | 作用                        |
| ----- | -------------------------- | ----------- | --------------------------- |
| `web` | Nginx + React              | 对外 `80`   | 前端页面，`/api` 转发给后端 |
| `api` | Node.js + Express + Prisma | 内部 `3000` | REST API，连接数据库        |
| `db`  | PostgreSQL 16              | 内部 `5432` | 数据存储                    |

### Docker 镜像说明（5 个镜像）

执行 `docker compose up -d --build` 时，Docker Desktop 的 Images 列表里通常会看到 5 个镜像。**真正跑业务的只有 3 个容器**（对应下方前 3 行）；另外 2 个是构建时引用的官方基础镜像，不会单独起容器。

```
浏览器 → localhost:80
           ↓
    mini-app-web (Nginx + 前端静态文件)
           ↓ /api 代理
    mini-app-api (Node + Express + Prisma)
           ↓
    postgres (PostgreSQL 数据库)

node:20-alpine  → 用来 build/run api 和 build 前端
nginx:alpine    → 用来 run web
```

| 镜像 | 类型 | 干什么 | 来源 |
| ---- | ---- | ------ | ---- |
| `postgres:16-alpine` | 运行时镜像 | 跑 PostgreSQL，持久化业务数据 | `docker-compose.yml` 中 `db.image` |
| `mini-app-api:latest` | 应用镜像 | Node 后端，提供 `/users` 等 API | `docker-compose.yml` → `backend/Dockerfile` |
| `mini-app-web:latest` | 应用镜像 | Nginx 托管前端静态文件，反代 `/api` | `docker-compose.yml` → `frontend/Dockerfile` |
| `node:20-alpine` | 基础镜像 | 提供 Node.js 环境，供 api 运行及前端 build | `backend/Dockerfile`、`frontend/Dockerfile` 的 `FROM` |
| `nginx:alpine` | 基础镜像 | 提供 Nginx，作为 web 最终运行环境 | `frontend/Dockerfile` 多阶段构建的最终 `FROM` |

**为什么不用 1 个镜像包打天下？**

这是业内常见的 **「一个服务一个容器（一个镜像）」** 方案，而不是把所有东西塞进同一个镜像：

| 原因 | 说明 |
| ---- | ---- |
| 职责分离 | 前端、后端、数据库变更频率和升级方式不同，应独立构建、独立重启 |
| 数据库独立 | PostgreSQL 需要独立持久化、备份、升级，应使用官方维护的 `postgres` 镜像，而不是打包进应用镜像 |
| 独立扩缩容 | 线上流量大时可单独扩容 `web` / `api`，数据库通常不会跟着前端一起水平扩展 |
| 故障隔离 | api 挂了可以只重启 api 容器，不影响 db；日志与监控也按容器拆分，更易排查 |
| 镜像更小 | 前端 build 阶段需要 Node，运行时只需 Nginx + 静态文件；硬合并会导致镜像臃肿 |
| 容器设计原则 | Docker / K8s 生态普遍遵循「一个容器一个主进程、一个职责」，便于 CI/CD 与编排 |

> 技术上可以用单容器 + 多进程（如 supervisord）同时跑 Nginx、Node、PostgreSQL，但生产环境几乎不这么做。本地演示或小 PoC 可能合并，本项目目标是接近真实生产的 CI/CD 流程，因此采用 web + api + db 三分离。

---

## 部署流程：0 → 1 CI/CD 上云

### 阶段一：本地验证

```bash
# 进入项目根目录
cd mini-app

# 构建并启动三个容器
docker compose up -d --build

# 浏览器访问
# http://localhost          → React 页面
# http://localhost/api/users → JSON 数据（可选）
```

**验收：** 页面显示 alice、bob，能添加新用户。

---

### 阶段二：推送代码到 GitHub

```bash
git init
git add .
git commit -m "init: react + node + prisma"
git branch -M main
git remote add origin git@github.com:你的用户名/mini-app.git
git push -u origin main
```

---

### 阶段三：云服务器首次手动部署

**1. 购买云服务器（阿里云/腾讯云）**

- 镜像：Ubuntu 22.04
- 安全组放行：`22`（SSH）、`80`（HTTP）

**2. SSH 登录并安装环境**

```bash
ssh root@你的公网IP

apt update && apt install -y docker.io docker-compose-plugin git
systemctl enable docker && systemctl start docker
```

**3. 克隆项目并启动**

```bash
cd /opt
git clone https://github.com/你的用户名/mini-app.git
chmod +x /opt/mini-app/deploy.sh
cd mini-app
docker compose up -d --build
```

**4. 验证**

浏览器访问 `http://你的公网IP`，确认页面正常。

**此时已完成：** Linux → Docker Compose → 云部署 → PostgreSQL + Prisma + React + Node.js 全链路跑通。

---

### 阶段四：配置 CI/CD 自动部署

**1. 生成交部署专用 SSH 密钥（本机执行）**

```bash
ssh-keygen -t ed25519 -f ~/.ssh/mini_app_deploy -N ""
```

- 公钥 `mini_app_deploy.pub` → 追加到云服务器 `/root/.ssh/authorized_keys`
- 私钥 `mini_app_deploy` 全文 → 存入 GitHub Secret

**2. GitHub 仓库配置 Secrets**

路径：仓库 → Settings → Secrets and variables → Actions

| Secret 名称 | 说明                        |
| ----------- | --------------------------- |
| `SSH_HOST`  | 云服务器公网 IP             |
| `SSH_USER`  | SSH 用户名，如 `root`       |
| `SSH_KEY`   | 私钥全文（含 BEGIN/END 行） |
| `SSH_PORT`  | SSH 端口，默认 `22`         |

**3. 自动部署触发流程**

```
开发者 push 代码到 main
        │
        ▼
GitHub Actions 读取 .github/workflows/deploy.yml
        │
        ▼
通过 SSH 连接云服务器
        │
        ▼
执行 /opt/mini-app/deploy.sh
        │
        ├── git pull origin main      # 拉最新代码
        ├── docker compose up -d --build  # 重建并启动容器
        └── docker image prune -f     # 清理旧镜像
        │
        ▼
线上服务自动更新（约 1～3 分钟）
```

**4. 验证 CI/CD**

```bash
# 本地改一行代码，例如 frontend/src/App.jsx 标题改为 "Mini App v2"
git add .
git commit -m "test: ci/cd deploy"
git push
```

打开 GitHub → Actions，确认 workflow 绿勾；刷新 `http://公网IP` 看到更新。

---

## 本地开发（不用 Docker 跑前后端）

```bash
# 终端 1：只启动 PostgreSQL
docker compose -f docker-compose.dev.yml up -d

# 终端 2：backend
cd backend
# Windows CMD:
set DATABASE_URL=postgres://app:secret@localhost:5432/appdb
# Windows PowerShell / Linux / macOS:
# export DATABASE_URL=postgres://app:secret@localhost:5432/appdb
npx prisma db push
npm start

# 终端 3：frontend
cd frontend
npm install
npm run dev
# 访问 http://localhost:5173（Vite 会把 /api 代理到 localhost:3000）
```

---

## 常用命令

| 场景                 | 命令                               |
| -------------------- | ---------------------------------- |
| 生产环境启动         | `docker compose up -d --build`     |
| 查看日志             | `docker compose logs -f api`       |
| 停止服务             | `docker compose down`              |
| 停止并删数据卷       | `docker compose down -v`           |
| 手动部署（云服务器） | `/opt/mini-app/deploy.sh`          |
| Prisma 同步 schema   | `cd backend && npx prisma db push` |

---

## 常见问题

| 现象                    | 排查                                                         |
| ----------------------- | ------------------------------------------------------------ |
| 外网访问超时            | 检查云安全组是否放行 80 端口                                 |
| 页面能开，用户列表报错  | `docker compose logs api` 查看 Prisma/数据库连接             |
| `/api/users` 502        | `docker compose ps` 确认 api 容器在运行                      |
| GitHub Actions SSH 失败 | 检查 Secrets 私钥格式、authorized_keys、22 端口              |
| 改代码线上未更新        | 看 Actions 是否成功；服务器 `cd /opt/mini-app && git log -1` |

---

## 技术栈

- **前端：** React 18 + Vite 5
- **后端：** Node.js 20 + Express
- **ORM：** Prisma 5
- **数据库：** PostgreSQL 16
- **容器：** Docker + Docker Compose
- **CI/CD：** GitHub Actions + SSH 部署
- **Web 服务器：** Nginx（生产环境托管前端 + 反代 API）
