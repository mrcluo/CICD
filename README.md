# CICD

Prisma + PostgreSQL + React + Node.js 全栈示例项目，支持 Docker Compose 本地/生产运行，以及 GitHub Actions CI/CD 自动部署到云服务器。

---

## 目录结构

```
CICD/
├── .github/
│   └── workflows/
│       └── deploy.yml          # CI/CD：push 到 master 后 SSH 触发云服务器部署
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
    cicd-web (Nginx + 前端静态文件)
           ↓ /api 代理
    cicd-api (Node + Express + Prisma)
           ↓
    postgres (PostgreSQL 数据库)

node:20-alpine  → 用来 build/run api 和 build 前端
nginx:alpine    → 用来 run web
```

| 镜像                  | 类型       | 干什么                                     | 来源                                                  |
| --------------------- | ---------- | ------------------------------------------ | ----------------------------------------------------- |
| `postgres:16-alpine`  | 运行时镜像 | 跑 PostgreSQL，持久化业务数据              | `docker-compose.yml` 中 `db.image`                    |
| `cicd-api:latest` | 应用镜像   | Node 后端，提供 `/users` 等 API            | `docker-compose.yml` → `backend/Dockerfile`           |
| `cicd-web:latest` | 应用镜像   | Nginx 托管前端静态文件，反代 `/api`        | `docker-compose.yml` → `frontend/Dockerfile`          |
| `node:20-alpine`      | 基础镜像   | 提供 Node.js 环境，供 api 运行及前端 build | `backend/Dockerfile`、`frontend/Dockerfile` 的 `FROM` |
| `nginx:alpine`        | 基础镜像   | 提供 Nginx，作为 web 最终运行环境          | `frontend/Dockerfile` 多阶段构建的最终 `FROM`         |

**为什么不用 1 个镜像包打天下？**

这是业内常见的 **「一个服务一个容器（一个镜像）」** 方案，而不是把所有东西塞进同一个镜像：

| 原因         | 说明                                                                                          |
| ------------ | --------------------------------------------------------------------------------------------- |
| 职责分离     | 前端、后端、数据库变更频率和升级方式不同，应独立构建、独立重启                                |
| 数据库独立   | PostgreSQL 需要独立持久化、备份、升级，应使用官方维护的 `postgres` 镜像，而不是打包进应用镜像 |
| 独立扩缩容   | 线上流量大时可单独扩容 `web` / `api`，数据库通常不会跟着前端一起水平扩展                      |
| 故障隔离     | api 挂了可以只重启 api 容器，不影响 db；日志与监控也按容器拆分，更易排查                      |
| 镜像更小     | 前端 build 阶段需要 Node，运行时只需 Nginx + 静态文件；硬合并会导致镜像臃肿                   |
| 容器设计原则 | Docker / K8s 生态普遍遵循「一个容器一个主进程、一个职责」，便于 CI/CD 与编排                  |

> 技术上可以用单容器 + 多进程（如 supervisord）同时跑 Nginx、Node、PostgreSQL，但生产环境几乎不这么做。本地演示或小 PoC 可能合并，本项目目标是接近真实生产的 CI/CD 流程，因此采用 web + api + db 三分离。

### 核心 Docker 文件说明

项目里与容器化最相关的三个文件分工如下：

```text
docker-compose.yml          ← 总指挥（起几个容器、怎么连、谁对外暴露端口）
      │
      ├── build ./backend  →  backend/Dockerfile   →  cicd-api 镜像
      ├── build ./frontend →  frontend/Dockerfile  →  cicd-web 镜像
      └── image postgres   →  官方镜像              →  cicd-db 容器
```

执行 `docker compose up -d --build` 时：按两个 Dockerfile **构建** api / web 镜像 → 拉取 postgres → 按 compose **启动 3 个容器**并组网。

| 文件 | 管什么 | 不负责什么 |
| ---- | ------ | ---------- |
| `docker-compose.yml` | 几个服务、环境变量、卷、端口、启动顺序 | 具体 npm / nginx 构建细节 |
| `backend/Dockerfile` | 后端怎么装依赖、generate Prisma、启动 API | 80 端口、前端、Nginx |
| `frontend/Dockerfile` | 前端怎么 build、Nginx 怎么托管静态文件 | 数据库、Prisma db push |

#### 1. `docker-compose.yml` — 编排文件

**作用：** 定义「要跑哪些服务、怎么连、谁先谁后、哪个端口对公网」。

**`db` — 数据库**

```yaml
db:
  image: postgres:16-alpine          # 直接用官方镜像，无需 Dockerfile
  environment: ...                   # 初始化用户 app / 密码 secret / 库 appdb
  volumes:
    - pgdata:/var/lib/postgresql/data  # 数据持久化，删容器不删数据
  healthcheck: ...                   # 就绪检测，通过后才启动 api
```

**`api` — 后端**

```yaml
api:
  build: ./backend                   # 使用 backend/Dockerfile 构建
  environment:
    DATABASE_URL: postgres://app:secret@db:5432/appdb  # 主机名 db = 服务名
  depends_on:
    db:
      condition: service_healthy     # 等 db 健康后再启动
```

- 无 `ports`：3000 **不映射公网**，仅 Docker 内网给 web 访问。

**`web` — 前端入口**

```yaml
web:
  build: ./frontend
  ports:
    - "80:80"                        # 宿主机 80 → web 容器 80（公网入口）
  depends_on:
    - api
```

- **`80:80` 是公网 IP 能访问项目的直接原因**（还需防火墙放行 80）。

**`volumes: pgdata`** — 声明数据库持久化卷。

> 类比：`docker-compose.yml` 是「开机清单」—— 起 db、api、web，db 先就绪，api 连 db，web 占 80 并依赖 api。

#### 2. `backend/Dockerfile` — 后端镜像

**作用：** 把 Node + Express + Prisma 打成 **`cicd-api`** 镜像。

```dockerfile
FROM node:20-alpine                 # 基础镜像
WORKDIR /app
RUN apk add --no-cache openssl      # Prisma 需要

COPY package*.json ./               # 先复制依赖清单（利用 Docker 缓存）
COPY prisma ./prisma/
RUN npm install
RUN npx prisma generate             # 生成 @prisma/client

COPY . .                            # 再复制 src/ 等源码
EXPOSE 3000
CMD ["sh", "-c", "npx prisma db push && node src/index.js"]
```

| 步骤 | 说明 |
| ---- | ---- |
| 先 COPY package / prisma | 依赖不变时复用缓存，构建更快 |
| `prisma generate` | 构建时生成 ORM 客户端 |
| `CMD ... db push && node ...` | **每次容器启动**：先同步表结构，再启动 API |

> 公网 IP **不直接读** `/opt/CICD/backend/` 目录；是此 Dockerfile 把代码**打进镜像**，容器跑镜像里的代码。

#### 3. `frontend/Dockerfile` — 前端镜像（多阶段构建）

**作用：** React 构建为静态文件，用 Nginx 托管，打成 **`cicd-web`** 镜像。

**阶段 1 — build（Node 环境编译）**

```dockerfile
FROM node:20-alpine AS build
...
RUN npm run build                   # Vite → 产出 dist/
```

**阶段 2 — 运行（仅 Nginx + 静态文件）**

```dockerfile
FROM nginx:alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
```

| 点 | 说明 |
| -- | ---- |
| 多阶段构建 | 最终镜像不含 node_modules，体积更小 |
| `nginx.conf` | 决定 `/` 走静态文件、`/api/` 反代到 `api:3000` |
| `EXPOSE 80` | 配合 compose 的 `80:80` 对外服务 |

**`frontend/nginx.conf` 路由（与 Dockerfile 配合）**

| 访问路径 | 处理方式 |
| -------- | -------- |
| `http://公网IP/` | Nginx 返回 `/usr/share/nginx/html`（React） |
| `http://公网IP/api/users` | 反代到 `http://api:3000/users` |

#### 三者协作：一次请求怎么走

```text
http://公网IP/
  → compose ports 80:80
  → web 容器（frontend/Dockerfile 构建）
  → nginx.conf location /
  → 返回 index.html + JS/CSS

http://公网IP/api/users
  → web 容器 nginx location /api/
  → api:3000（backend/Dockerfile 构建）
  → Prisma → db:5432（compose 里的 postgres）
```

#### 与服务器目录、CI/CD 的关系

| 环节 | 涉及文件 |
| ---- | -------- |
| 服务器代码目录 | `/opt/CICD`（含这三个文件） |
| 自动部署 | `deploy.sh` → `docker compose up -d --build` |
| 改 API / 数据库连接 | `backend/Dockerfile` + compose 的 `db` / `api` |
| 改页面路由 / 加 `/ai` 等 | `frontend/nginx.conf` + 可能改 `frontend/Dockerfile` |
| 改对外端口 | `docker-compose.yml` 的 `web.ports` + 云防火墙 |

---

## 部署流程：0 → 1 CI/CD 上云

### 阶段一：本地验证

```bash
# 进入项目根目录
cd CICD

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
git branch -M master
git remote add origin git@github.com:你的用户名/CICD.git
git push -u origin master
```

---

### 阶段三：云服务器首次手动部署

**1. 购买云服务器（阿里云/腾讯云）**

- 镜像：Ubuntu 22.04
- 安全组放行：`22`（SSH）、`80`（HTTP）

**2. SSH 登录并安装环境**

> Ubuntu 22.04 默认 apt 源**没有** `docker-compose-plugin`。阿里云服务器建议直接用**阿里云 Docker CE 镜像源**，比 `download.docker.com` 更稳。

```bash
ssh root@你的公网IP

# 若之前装失败过，先清理残留源
rm -f /etc/apt/sources.list.d/docker.list

# 安装基础工具
apt update
apt install -y ca-certificates curl gnupg git

# 添加 Docker GPG 公钥 + 阿里云镜像源（含 docker compose v2 插件）
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://mirrors.aliyun.com/docker-ce/linux/ubuntu/gpg | gpg --dearmor -o /etc/apt/keyrings/docker.gpg
chmod a+r /etc/apt/keyrings/docker.gpg
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://mirrors.aliyun.com/docker-ce/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | tee /etc/apt/sources.list.d/docker.list > /dev/null

apt update
apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
systemctl enable docker && systemctl start docker

# 验证
docker --version
docker compose version
```

若 `apt update` 报 `NO_PUBKEY 7EA0A9C3F273FCD8` 或 `repository is not signed`，说明 GPG 公钥没导入成功，执行：

```bash
rm -f /etc/apt/sources.list.d/docker.list /etc/apt/keyrings/docker.gpg
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://mirrors.aliyun.com/docker-ce/linux/ubuntu/gpg | gpg --dearmor -o /etc/apt/keyrings/docker.gpg
chmod a+r /etc/apt/keyrings/docker.gpg
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://mirrors.aliyun.com/docker-ce/linux/ubuntu jammy stable" | tee /etc/apt/sources.list.d/docker.list
apt update
```

**2.1 配置 Docker Hub 镜像加速（国内服务器必做）**

`docker compose up` 需要从 Docker Hub 拉 `postgres`、`node`、`nginx` 等镜像。国内直连 `registry-1.docker.io` 常超时（`i/o timeout`），需配置镜像加速：

1. 登录 [阿里云容器镜像服务 → 镜像工具 → 镜像加速器](https://cr.console.aliyun.com/cn-hangzhou/instances/mirrors)，复制你的专属加速地址（形如 `https://xxxx.mirror.aliyuncs.com`）
2. 写入 Docker 配置并重启：

```bash
mkdir -p /etc/docker
cat > /etc/docker/daemon.json <<'EOF'
{
  "registry-mirrors": [
    "https://你的ID.mirror.aliyuncs.com"
  ]
}
EOF
systemctl daemon-reload
systemctl restart docker
```

验证：`docker info | grep -A2 "Registry Mirrors"` 应能看到刚配置的地址。

**3. 克隆项目并启动**

```bash
cd /opt
git clone https://github.com/你的用户名/CICD.git
chmod +x /opt/CICD/deploy.sh
cd /opt/CICD
docker compose up -d --build
```

**4. 验证**

浏览器访问 `http://你的公网IP`，确认页面正常。

**此时已完成：** Linux → Docker Compose → 云部署 → PostgreSQL + Prisma + React + Node.js 全链路跑通。

---

### 阶段四：配置 CI/CD 自动部署

> 详细步骤、链路图与踩坑见下方 **「实战复盘 → 阶段四：CI/CD 自动部署」**。

手动部署跑通后，配置 GitHub Actions：**本地 push → 云服务器自动拉代码并重建容器**。

**一次性配置（3 步）：**

1. 本机生成部署专用 SSH 密钥，公钥写入服务器 `authorized_keys`，私钥存入 GitHub Secret
2. GitHub 仓库配置 4 个 Secrets：`SSH_HOST` / `SSH_USER` / `SSH_KEY` / `SSH_PORT`
3. 服务器确认 `chmod +x /opt/CICD/deploy.sh` 且能手动跑通

**日常部署（配置完成后每次只需）：**

```bash
git add .
git commit -m "feat: xxx"
git push origin master    # 推送到 master 触发 Actions
# → GitHub Actions SSH 连服务器 → 执行 deploy.sh → 约 1～3 分钟线上更新
```

**涉及文件：**

| 文件 | 作用 |
| ---- | ---- |
| `.github/workflows/deploy.yml` | push 到 `master` 时触发，SSH 执行 `deploy.sh` |
| `deploy.sh` | `git pull` → `docker compose up -d --build` → 清理旧镜像 |

**验收：** GitHub Actions 绿勾 + 刷新 `http://公网IP` 看到代码变更。

---

## 实战复盘：本地 → Git → 云服务器 → CI/CD 自动部署

> 本节记录从零到 CI/CD 自动部署的完整路径，以及实际踩过的坑。

### 整体流程

```
本地 Windows 验证（Docker Desktop）
        │  docker compose up -d --build
        │  浏览器 http://localhost 验收
        ▼
推送代码到 GitHub（单一事实来源）
        │  git init → add → commit → push
        ▼
购买阿里云 ECS（Ubuntu 22.04）
        │  安全组放行 22、80
        ▼
SSH 登录 → 安装 Docker + Compose
        │  配置 Docker Hub 镜像加速
        ▼
git clone → docker compose up -d --build
        │  浏览器 http://公网IP 验收
        ▼
✅ 手动部署跑通
        │
        ▼
配置 GitHub Actions（SSH 密钥 + Secrets）
        │  push 到 master 分支触发
        ▼
GitHub Actions SSH 连服务器 → 执行 deploy.sh
        │  git pull + docker compose up -d --build
        ▼
✅ CI/CD 自动部署跑通
        │  本地改代码 push → 线上自动更新
        ▼
（后续）HTTPS / 域名 / 监控 等生产增强
```

### 各阶段验收标准

| 阶段 | 关键命令 / 操作 | 怎么算成功 |
| ---- | --------------- | ---------- |
| **1. 本地验证** | `docker compose up -d --build` | `http://localhost` 显示用户列表，能添加用户 |
| **2. Git 托管** | `git push -u origin master` | GitHub 仓库能看到完整代码 |
| **3. 装 Docker** | 阿里云源安装 + 镜像加速 | `docker compose version` 有输出 |
| **4. 云上部署** | `git clone` + `docker compose up -d --build` | `docker compose ps` 三个容器 Running/Healthy |
| **5. 公网访问** | 安全组放行 80 | `http://公网IP` 打开页面正常 |
| **6. CI/CD** | 配 Secrets + `git push` | Actions 绿勾；刷新公网 IP 看到代码变更 |

### 阶段一：本地验证

**用什么文件：** 默认 `docker-compose.yml`（**不是** `docker-compose.dev.yml`）。

| 文件                     | 用途                                        |
| ------------------------ | ------------------------------------------- |
| `docker-compose.yml`     | 本地验收 + 生产部署：db + api + web 三容器  |
| `docker-compose.dev.yml` | 日常开发：只起 PostgreSQL，前后端在宿主机跑 |

```bash
# Windows 先启动 Docker Desktop
cd CICD
docker compose up -d --build
# 浏览器 → http://localhost
```

本地 Docker Desktop 的 Images 列表会出现 5 个镜像（3 个业务相关 + 2 个基础镜像），详见上文「Docker 镜像说明」。

---

### 阶段二：Git 托管

```bash
git init
git add .
git commit -m "init: CICD"
git branch -M master
git remote add origin git@github.com:你的用户名/CICD.git
git push -u origin master
```

代码上云后，服务器通过 `git clone` 拉取，而不是手动拷贝文件——这是后续 CI/CD 的基础。

---

### 阶段三：云服务器安装 Docker 并部署

**环境：** 阿里云 ECS · Ubuntu 22.04 · 项目克隆到 `/opt/CICD`。

```bash
# 1. 安装 Docker（阿里云 apt 源）
# 见上文「阶段三 → 2. SSH 登录并安装环境」

# 2. 配置 Docker Hub 镜像加速
# 见上文「2.1 配置 Docker Hub 镜像加速」

# 3. 克隆并启动
cd /opt
git clone https://github.com/你的用户名/CICD.git
chmod +x /opt/CICD/deploy.sh
cd /opt/CICD
docker compose up -d --build
```

**部署成功时的输出：**

```
✔ cicd-db-1   Healthy
✔ cicd-api-1  Started
✔ cicd-web-1  Started
```

**公网访问：** 阿里云安全组入方向放行 **TCP 80**，浏览器访问 `http://公网IP`（用 `http://`，暂无 HTTPS）。

---

### 阶段四：CI/CD 自动部署

手动部署跑通后，配置 GitHub Actions，实现 **本地改代码 → push → 线上自动更新**，无需再 SSH 登录服务器。

#### 前置条件（阶段四开始前确认）

| 检查项 | 命令 / 位置 | 期望 |
| ------ | ----------- | ---- |
| 手动部署已成功 | `docker compose ps` | db Healthy，api/web Started |
| 项目在服务器上的路径 | `/opt/CICD` | 与 `deploy.yml`、`deploy.sh` 中路径一致 |
| 部署脚本可执行 | `ls -l /opt/CICD/deploy.sh` | 有 `x` 权限 |
| 安全组 | 阿里云控制台 | 入方向放行 **22**（Actions SSH 连服务器） |
| 分支名 | 本地 + GitHub + `deploy.sh` | 统一为 **`master`**（见踩坑 #11） |

#### 涉及文件

| 文件 | 作用 |
| ---- | ---- |
| `.github/workflows/deploy.yml` | push 到 `master` 分支时触发，SSH 连服务器执行部署脚本 |
| `deploy.sh` | 服务器上的部署脚本：`git pull` → `docker compose up -d --build` → 清理旧镜像 |

**workflow 完整内容（`.github/workflows/deploy.yml`）：**

```yaml
name: Deploy

on:
  push:
    branches: [master]       # 仅 master 分支 push 触发

jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - name: Deploy to cloud
        uses: appleboy/ssh-action@v1.0.3
        with:
          host: ${{ secrets.SSH_HOST }}
          username: ${{ secrets.SSH_USER }}
          key: ${{ secrets.SSH_KEY }}
          port: ${{ secrets.SSH_PORT }}
          script: /opt/CICD/deploy.sh   # 在服务器上执行的命令
```

**deploy.sh 完整内容：**

```bash
#!/bin/bash
set -e
cd /opt/CICD
git pull origin master
docker compose up -d --build
docker image prune -f
echo "deploy ok $(date)"
```

> 路径 `/opt/CICD` 须与服务器上 `git clone` 的目录一致；若改了目录名，需同步改 `deploy.yml` 里的 `script` 路径。

#### 一次性配置（只需做一次）

##### 步骤 1：生成交部署专用 SSH 密钥（本机 Windows 执行）

```bash
ssh-keygen -t ed25519 -f ~/.ssh/CICD_deploy -N ""
```

会生成两个文件：

| 文件 | 放哪里 |
| ---- | ------ |
| `CICD_deploy.pub`（公钥） | 追加到服务器 `/root/.ssh/authorized_keys` |
| `CICD_deploy`（私钥） | 存入 GitHub Secret `SSH_KEY` |

**把公钥加到服务器：**

```bash
# 本机查看公钥
cat ~/.ssh/CICD_deploy.pub

# SSH 登录服务器后追加（把下面整行换成你的公钥内容）
echo "ssh-ed25519 AAAA...你的公钥..." >> /root/.ssh/authorized_keys
chmod 600 /root/.ssh/authorized_keys
```

**验证密钥是否生效（本机）：**

```bash
ssh -i ~/.ssh/CICD_deploy root@你的公网IP "echo ok"
# 输出 ok 且不要求密码即 OK
```

#### 步骤 2：GitHub 仓库配置 Secrets

路径：**仓库 → Settings → Secrets and variables → Actions → New repository secret**

| Secret 名称 | 值 | 示例 |
| ----------- | -- | ---- |
| `SSH_HOST` | 云服务器公网 IP | `47.xxx.xxx.xxx` |
| `SSH_USER` | SSH 用户名 | `root` |
| `SSH_KEY` | 私钥**全文**（含 `BEGIN` / `END` 行） | 打开 `~/.ssh/CICD_deploy` 全部复制 |
| `SSH_PORT` | SSH 端口 | `22` |

#### 步骤 3：确认服务器 deploy.sh 可执行

```bash
chmod +x /opt/CICD/deploy.sh
# 手动试跑一次
/opt/CICD/deploy.sh
# 应输出 deploy ok 和时间戳
```

#### 日常 CI/CD 工作流（配置完成后）

```
本地改代码
    │  git add / commit
    ▼
git push origin master
    │
    ▼
GitHub Actions 自动触发（无需人工点按钮）
    │  appleboy/ssh-action 连服务器 22 端口
    ▼
服务器执行 /opt/CICD/deploy.sh
    │  git pull → docker compose up -d --build → 清理旧镜像
    ▼
http://公网IP 约 1～3 分钟内自动更新
```

```bash
# 示例：改前端标题后发布
# 编辑 frontend/src/App.jsx
git add .
git commit -m "feat: update page title"
git push origin master

# 然后去 GitHub → Actions 看进度，完成后刷新公网 IP
```

#### 步骤 4：首次 push 触发自动部署（验收用）

```bash
# 本地改一行代码，例如 frontend/src/App.jsx 标题改为 "CICD v2"
git add .
git commit -m "test: ci/cd deploy"
git push origin master
```

#### 步骤 5：验收 CI/CD

1. 打开 GitHub → **Actions** 标签，最新 workflow 应为绿色 ✓
2. 浏览器刷新 `http://公网IP`，确认页面已更新
3. 服务器上验证：

```bash
cd /opt/CICD && git log -1 --oneline
docker compose ps
```

#### CI/CD 完整链路图

```
┌─────────────┐    git push     ┌──────────────────┐
│  本地开发机   │ ──────────────→ │  GitHub 仓库      │
│  改代码 commit│   master 分支   │  (代码单一来源)   │
└─────────────┘                 └────────┬─────────┘
                                         │ 触发
                                         ▼
                                ┌──────────────────┐
                                │ GitHub Actions    │
                                │ deploy.yml        │
                                │ appleboy/ssh-action│
                                └────────┬─────────┘
                                         │ SSH 22 端口
                                         ▼
                                ┌──────────────────┐
                                │ 阿里云 ECS         │
                                │ /opt/CICD/deploy.sh│
                                │  ├ git pull        │
                                │  ├ compose build   │
                                │  └ image prune     │
                                └────────┬─────────┘
                                         │
                                         ▼
                                http://公网IP 自动更新
```

---

## 数据库与 CI/CD

> 前后端代码走 Git → GitHub Actions → Docker 镜像重建；**数据库实例和数据留在服务器上**，不单独走一条「数据库 CI/CD 流水线」。

### 三样东西别混淆

| 东西 | 是什么 | 存在哪 | 会不会随 `git push` 变 |
| ---- | ------ | ------ | --------------------- |
| **schema 定义** | 表长什么样（代码） | Git → 打进 `api` 镜像 | ✅ 每次重建 api 镜像会变 |
| **Prisma Client** | 后端访问 DB 的生成代码 | `api` 镜像内 `node_modules` | ✅ 随 schema 重新 `generate` |
| **真实数据** | 用户、业务记录 | 服务器 Docker 卷 `pgdata` | ❌ 不重建，除非手动 `down -v` |

### 部署时数据库发生了什么

```
git push master
        ↓
GitHub Actions SSH → /opt/CICD/deploy.sh
        ↓
git pull + docker compose up -d --build
        ↓
┌─────────────────────────────────────────────────────────┐
│  第 1 步：重建 api / web 镜像（在阿里云上 build）         │
│    COPY prisma/schema.prisma  →  schema 进镜像           │
│    RUN npx prisma generate    →  生成 @prisma/client     │
└─────────────────────────────────────────────────────────┘
        ↓
┌─────────────────────────────────────────────────────────┐
│  第 2 步：api 容器重启（Dockerfile CMD 自动执行）         │
│    npx prisma db push  →  对比 schema，改 PostgreSQL 表结构 │
│    node src/index.js   →  启动 API                       │
└─────────────────────────────────────────────────────────┘
        ↓
db 容器 + pgdata 卷不动，已有数据保留
```

> **注意：** 上述 build 和 `db push` **不是**在 GitHub Actions runner 里执行，而是 Actions SSH 触发后，在**云服务器**上由 `docker compose` 和容器启动命令自动完成。

### 相关文件

| 文件 | 作用 |
| ---- | ---- |
| `backend/prisma/schema.prisma` | 表结构「图纸」，提交 Git，随代码版本管理 |
| `backend/Dockerfile` | build 时 `prisma generate`；启动时 `prisma db push && node ...` |
| `docker-compose.yml` | `db` 服务 + `pgdata` 卷持久化数据 |
| `deploy.sh` | 只负责 `git pull` + `compose up --build`，不直接操作数据库 |

### Demo：加字段如何自动上线

**1. 本地改 schema（示例：给 User 加 `email`）**

```prisma
model User {
  id        Int      @id @default(autoincrement())
  name      String
  email     String?  // 新增
  createdAt DateTime @default(now())
}
```

**2. 改后端接口，commit 并 push**

```bash
git add backend/prisma/schema.prisma backend/src/index.js
git commit -m "feat: add email to User"
git push origin master
```

**3. CI/CD 自动执行后，PostgreSQL 变化**

```sql
-- db push 前
id | name  | createdAt
 1 | alice | ...
 2 | bob   | ...

-- db push 后（老数据还在，新列默认为 NULL）
id | name  | email | createdAt
 1 | alice | NULL  | ...
 2 | bob   | NULL  | ...
```

### `db push` vs `migrate`（迁移）

本项目学习阶段用 **`db push`**（简单直接）：

| | `db push` | `migrate` |
| -- | --------- | --------- |
| 命令 | `npx prisma db push` | `npx prisma migrate deploy` |
| 产物 | 无迁移 SQL 文件，直接改库 | `prisma/migrations/` 下 SQL 进 Git |
| 适用 | 小项目、原型 | 生产、团队协作、需审计/回滚 |
| 触发时机 | 容器启动 CMD | 同样在部署时执行 |

### 什么不走 CI/CD

| 内容 | 说明 |
| ---- | ---- |
| PostgreSQL 容器 | 一般不因 push 而删除重建 |
| `pgdata` 卷里的数据 | 持久化在磁盘，部署不会清空 |
| 单独的数据库部署流水线 | 业内通常没有；schema 变更跟着 api 部署走 |

**危险操作（会删数据）：**

```bash
docker compose down -v   # ⚠️ 删除 pgdata 卷，数据全没
```

### 本地开发 vs 线上数据库

| 方式 | 说明 | 建议 |
| ---- | ---- | ---- |
| 本地连本地库 | `docker-compose.dev.yml` 起 PostgreSQL，`DATABASE_URL` 指 localhost | ✅ 推荐 |
| 本地直连线上库 | 能拿到真实数据，但可能误改生产 | ⚠️ 仅个人练手，不推荐 |

本地开发同步 schema：

```bash
cd backend
export DATABASE_URL=postgres://app:secret@localhost:5432/appdb
npx prisma db push
```

### 业内 vs 本项目（数据库）

对象关系映射（ORM）：用代码定义数据库结构，自动同步到数据库，Prisma 是一个 ORM。

| 操作 | 业内通常怎么做 | 你的项目里 |
| ---- | -------------- | ---------- |
| **建库、建表、改表结构** | 用 **迁移工具 / ORM**（代码定义 + 自动同步），不是手敲 SQL，也不是靠 Docker 本身 | **Prisma**：改 `backend/prisma/schema.prisma`，再 `npx prisma db push` 或 `prisma migrate`；线上随 CI/CD 在 api 容器启动时自动 `db push` |
| **看数据、改数据、调试** | 用 **GUI 客户端**（DBeaver、pgAdmin 等）连数据库 | 本机 **DBeaver** → **SSH 隧道** → 服务器上的 **PostgreSQL 容器**；或 SSH 登录后 `docker exec` + `psql`（命令行） |

> Docker 负责**跑** PostgreSQL 容器，不负责「建表逻辑」；表结构由 **Prisma + schema 文件** 管理，看数据用 **客户端 / psql**，分工与业内一致。

---

## QA 环境与生产环境

### 业内常见做法

| 环境 | 用途 | 典型位置 |
| ---- | ---- | -------- |
| **开发 (dev)** | 本机写代码、调试 | 电脑 `localhost` |
| **测试/QA (staging/qa)** | 联调、验收、测 bug | 独立测试服务器 |
| **生产 (prod)** | 真实用户访问 | 正式公网服务器 |

```
开发机 → push → GitHub
                    │
         ┌──────────┼──────────┐
         ▼          ▼          ▼
      跑测试    qa 分支     master 分支
                   │            │
              QA 服务器     生产服务器
              QA 数据库     生产数据库
```

要点：

- QA 和生产应是**两套独立环境**（不同服务器 / 不同库 / 不同域名或端口）
- QA 用来试错，生产对外服务
- 生产部署常加人工审批；QA 可全自动

### 本项目现状（单台阿里云）

当前配置：**只有一台阿里云 + `master` 分支自动部署**，相当于**没有单独 QA，push 即上生产**。

| 项目 | 现状 |
| ---- | ---- |
| 服务器 | 1 台（如 `47.xxx.xxx.xxx`） |
| 触发分支 | `master` → `.github/workflows/deploy.yml` |
| 部署路径 | `/opt/CICD` |
| 环境 | 仅生产 |

**一台机器能否硬拆 QA + 生产？** 技术上可以（不同目录 + 不同端口 + 各自 db 卷），例如：

```
/opt/CICD-prod  →  80 端口  →  生产
/opt/CICD-qa    →  8080 端口 →  QA
```

但不推荐在 2G 小机上这样做：资源争抢、故障不隔离、易搞混配置。**学习阶段建议：本机 Docker 当 QA，阿里云当生产。**

### 不同分支走不同 CI/CD（扩展方案）

业内通常 **qa 和 master 各走一条 workflow** 或同一 workflow 按分支区分：

**方式 A：两个 workflow 文件**

```yaml
# .github/workflows/deploy-qa.yml
on:
  push:
    branches: [qa]
# secrets: QA_SSH_HOST, script: /opt/CICD-qa/deploy.sh

# .github/workflows/deploy.yml（现有）
on:
  push:
    branches: [master]
# secrets: SSH_HOST, script: /opt/CICD/deploy.sh
```

**方式 B：同一 workflow，按分支选环境**

```yaml
# 伪代码示意
if: github.ref == 'refs/heads/qa'    →  SSH_HOST = secrets.QA_SSH_HOST
if: github.ref == 'refs/heads/master' → SSH_HOST = secrets.SSH_HOST
```

| 分支 | 常见 CI/CD 行为 |
| ---- | --------------- |
| `feature/*` | 只跑测试/构建，不部署 |
| `qa` / `develop` | 自动部署到 QA |
| `master` / `main` | 部署到生产（常加审批） |

### 环境对比一览

| 对比项 | QA / 测试 | 生产 (本项目) |
| ------ | --------- | ------------- |
| 服务器 | 独立测试机或本机 | 阿里云 ECS |
| 数据库 | 独立 QA 库 | 服务器 `pgdata` 卷 |
| 触发 | `qa` 分支 push | `master` 分支 push |
| 域名/IP | 测试 IP / 8080 | 公网 IP :80 |
| 数据 | 可随意清库、灌测试数据 | 需备份，慎用 `down -v` |

### 后续扩展 QA 的最小步骤（可选）

1. 本机用 `docker compose up` 或 `docker-compose.dev.yml` 作日常 QA
2. 或新增 `qa` 分支 + 第二台服务器 + `deploy-qa.yml`
3. GitHub Secrets 增加 `QA_SSH_HOST` 等，与生产 Secrets 分开
4. QA、生产各用独立 PostgreSQL，**禁止开发直连生产库**

---

### 踩坑记录（实际遇到的问题）

| #   | 阶段      | 现象                                                      | 原因                                                     | 解决办法                                                                             |
| --- | --------- | --------------------------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| 1   | 本地      | 不确定用哪个 compose 文件                                 | 项目有两个 yml                                           | 本地验收用 `docker-compose.yml`；`-f docker-compose.dev.yml` 仅用于宿主机开发        |
| 2   | 装 Docker | `Unable to locate package docker-compose-plugin`          | Ubuntu 22.04 默认 apt 源不含此包                         | 添加阿里云 Docker CE 源后再安装（见阶段三安装步骤）                                  |
| 3   | 装 Docker | 命令一行粘贴后 `docker.service does not exist`            | `systemctl enable docker` 被误拼进 `apt install` 参数里  | 用 `&&` 分隔：`apt install ... && systemctl enable docker && systemctl start docker` |
| 4   | 装 Docker | `NO_PUBKEY 7EA0A9C3F273FCD8` / `repository is not signed` | GPG 公钥未正确导入（`download.docker.com` 在国内不稳定） | 改用阿里云源：`mirrors.aliyun.com/docker-ce/linux/ubuntu/gpg`                        |
| 5   | 装 Docker | 安装过程中弹出「Daemons using outdated libraries」        | Ubuntu 的 `needrestart` 正常交互，不是报错               | 保持默认勾选，Tab 到 `<Ok>` 回车继续                                                 |
| 6   | 拉镜像    | `dial tcp ...:443: i/o timeout`                           | 国内 ECS 直连 Docker Hub 超时                            | 配置 `/etc/docker/daemon.json` 的 `registry-mirrors`（阿里云专属加速地址）           |
| 7   | 拉镜像    | `postgres:16-alpine: not found`（加速已配仍失败）         | 个人加速器对某些镜像返回 404 / 未同步                    | 从 DaoCloud 直连拉取并打标签（见下方「镜像拉取备用方案」）                           |
| 8   | 公网访问  | 容器 Running 但公网打不开                                 | 安全组未放行 80 端口                                     | 阿里云控制台 → 安全组 → 入方向添加 TCP 80                                            |
| 9   | CI/CD     | Actions SSH 连接失败                                      | 私钥格式不对 / 公钥未加到 authorized_keys / 22 未放行    | 检查 4 个 Secrets；本机 `ssh -i 私钥 root@IP` 测试免密登录                           |
| 10  | CI/CD     | Actions 成功但线上未更新                                  | `deploy.yml` 的 script 路径与服务器目录不一致              | 确认 `deploy.yml` 里 `script: /opt/CICD/deploy.sh` 与 clone 目录一致                 |
| 11  | CI/CD     | push 后 Actions 没触发                                    | workflow 监听 `master`，但 push 到了 `main`                | 统一用 `master` 分支，或改 `deploy.yml` 的 `branches`                                |
| 12  | CI/CD     | deploy.sh 报 git pull 失败                                | 服务器目录不是 git 仓库 / 分支名不对                       | 确认 `/opt/CICD` 是 `git clone` 来的；`deploy.sh` 里分支与远程一致                   |

#### 镜像拉取备用方案（`not found` 时用）

阿里云加速器配置正确但仍 `not found` 时，从 DaoCloud 直连拉取并打回官方标签：

```bash
cat > /etc/docker/daemon.json <<'EOF'
{
  "registry-mirrors": [
    "https://docker.m.daocloud.io",
    "https://你的ID.mirror.aliyuncs.com"
  ]
}
EOF
systemctl restart docker

docker pull docker.m.daocloud.io/library/postgres:16-alpine
docker tag  docker.m.daocloud.io/library/postgres:16-alpine postgres:16-alpine

docker pull docker.m.daocloud.io/library/node:20-alpine
docker tag  docker.m.daocloud.io/library/node:20-alpine node:20-alpine

docker pull docker.m.daocloud.io/library/nginx:alpine
docker tag  docker.m.daocloud.io/library/nginx:alpine nginx:alpine

cd /opt/CICD
docker compose up -d --build
```

若本机 Windows Docker 能正常拉镜像，也可 `docker save` → `scp` → 服务器 `docker load` 作为兜底。

---

### 完整进度一览（0 → 1 CI/CD）

| 阶段 | 内容 | 状态 |
| ---- | ---- | ---- |
| 1 | 本地 Docker 验证（`docker compose up -d --build`） | ✅ |
| 2 | 代码推送 GitHub（`git push origin master`） | ✅ |
| 3 | 云服务器安装 Docker + 镜像加速 | ✅ |
| 4 | 手动部署跑通（`git clone` + compose up） | ✅ |
| 5 | 公网访问（安全组放行 80） | ✅ |
| 6 | GitHub Actions CI/CD 自动部署 | 按「阶段四」配置 |

### 后续增强（可选）

| 方向 | 说明 |
| ---- | ---- |
| HTTPS | 用 Nginx + Let's Encrypt 或云厂商免费证书 |
| 自定义域名 | DNS A 记录指向公网 IP |
| 日志监控 | `docker compose logs -f` 或接入云监控 |
| 多环境 | 见上文「QA 环境与生产环境」；staging / prod 分支 + 不同 deploy workflow |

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
| CI/CD 自动部署       | 本地 `git push origin master`（触发 Actions） |
| 查看 Actions 日志    | GitHub 仓库 → Actions 标签         |
| 查看日志             | `docker compose logs -f api`       |
| 停止服务             | `docker compose down`              |
| 停止并删数据卷       | `docker compose down -v`           |
| 手动部署（云服务器） | `/opt/CICD/deploy.sh`              |
| Prisma 同步 schema   | `cd backend && npx prisma db push` |

---

## 常见问题

| 现象                    | 排查                                                                                         |
| ----------------------- | -------------------------------------------------------------------------------------------- |
| 拉镜像 `i/o timeout`    | 国内服务器需配置 `/etc/docker/daemon.json` 的 `registry-mirrors`（见上文 2.1）               |
| 拉镜像 `not found`      | 加速器已配仍失败时，用 DaoCloud 直连拉取 + `docker tag`（见「实战复盘 → 镜像拉取备用方案」） |
| 外网访问超时            | 检查云安全组是否放行 80 端口                                                                 |
| 页面能开，用户列表报错  | `docker compose logs api` 查看 Prisma/数据库连接                                             |
| `/api/users` 502        | `docker compose ps` 确认 api 容器在运行                                                      |
| GitHub Actions SSH 失败 | 检查 Secrets 私钥格式、authorized_keys、22 端口                                              |
| 改代码线上未更新        | 看 Actions 是否成功；服务器 `cd /opt/CICD && git log -1`                                   |
| push 后 Actions 未触发  | 确认 push 到 `master` 分支（workflow 监听 master，见 `deploy.yml`）                          |
| 部署后表结构未更新      | 看 api 容器日志是否有 `prisma db push` 报错；确认 `schema.prisma` 已 push                     |
| 部署后数据丢失          | 是否执行过 `docker compose down -v`；正常 deploy 不会删 `pgdata` 卷                         |
| QA 与生产混淆           | 本项目单台服务器仅作生产；QA 建议用本机 Docker，见「QA 环境与生产环境」                      |

---

## 技术栈

- **前端：** React 18 + Vite 5
- **后端：** Node.js 20 + Express
- **ORM：** Prisma 5
- **数据库：** PostgreSQL 16
- **容器：** Docker + Docker Compose
- **CI/CD：** GitHub Actions + SSH 部署
- **Web 服务器：** Nginx（生产环境托管前端 + 反代 API）
