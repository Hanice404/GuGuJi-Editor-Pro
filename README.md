# 咕咕机 · 网页编辑器（GuGuJi Editor Pro）

> 在浏览器里排版，点一下，纸条就从咕咕机里吐出来。

![界面截图](docs/screenshot-desktop.png)

一个给 **MEMOBIRD 咕咕机**（58mm 热敏打印机）用的本地 Web 编辑器：左边所见即所得地写内容，右边实时生成 1bit 点阵预览，点「发送打印」直接走官方开放接口出纸。整个项目**零前端依赖**（不用 html2canvas、canvas2bmp 之类的库），位图转换和 BMP 打包全部手写。

---

## 目录

- [特性](#特性)
- [打印效果](#打印效果)
- [部署方法](#部署方法)
  - [方式一：本机直接跑](#方式一本机直接跑最简单)
  - [方式二：云服务器 + systemd](#方式二云服务器--systemd推荐长期运行)
  - [方式三：Docker](#方式三docker一条命令)
  - [手机访问 / 局域网](#手机访问--局域网)
  - [反向代理与 HTTPS](#反向代理与-https)
- [首次配置](#首次配置三步)
- [配置项](#配置项)
- [打印参数怎么调](#打印参数怎么调)
- [三种打印模式](#三种打印模式)
- [工作原理](#工作原理)
- [服务端接口](#服务端接口)
- [安全提醒](#安全提醒)
- [排错](#排错)
- [目录结构](#目录结构)
- [许可](#许可)

---

## 特性

| | |
| --- | --- |
| ✍️ **所见即所得排版** | 字号（默认 22px）、加粗、斜体、下划线、删除线、左中右对齐、有序/无序列表、分隔线、插图（点选 / 粘贴 / 拖拽，自动按纸宽缩放） |
| 🖼 **1:1 点阵预览** | 右侧直接显示将要打印的 384 点单色位图，不是「大概长这样」，而是**逐点一致** |
| 🎛 **打印参数可调** | 阈值、浓度（gamma）、Floyd–Steinberg 抖动、反相 —— 打糊了、打黑了、字断了都能救回来 |
| 🖨 **三种打印模式** | 图形模式（`P:` 单色位图）、文本模式（`T:` GBK 文本）、网页打印（`printpaperFromUrl`） |
| 📱 **手机可用** | 单列布局，纸张按屏幕宽度等比缩放显示，但排版仍按 384 点真实宽度计算，换行不会跑偏 |
| 💾 **草稿自动保存** | 输入即存 localStorage，关掉浏览器不丢 |
| 🔐 **密钥留在本机** | `ak` 只存在服务端 `config.json`，不下发到前端、不进仓库 |
| 🧩 **零前端依赖** | 只有服务端一个依赖 `iconv-lite`（做 GBK 编码） |

---

## 打印效果

左侧编辑区 → 右侧 1bit 预览 → 真实出纸。下面这张就是送到打印机的原始点阵（384 × 305 点）：

![打印点阵](docs/sample-print.png)

---

## 部署方法

### 方式一：本机直接跑（最简单）

需要 **Node.js ≥ 18**（用到内置 `fetch`；推荐 20 / 22）。

```bash
git clone https://github.com/Hanice404/GuGuJi-Editor-Pro.git
cd GuGuJi-Editor-Pro
npm install          # 只装 iconv-lite 一个依赖
node server.js       # 或 npm start
```

打开 <http://127.0.0.1:8787> 即可。

> 用 pnpm / yarn 也行：`pnpm install && pnpm start`。
> 默认只监听 `127.0.0.1`，所以只有本机能访问 —— 这是有意的安全默认值。

---

### 方式二：云服务器 + systemd（推荐长期运行）

以 Ubuntu / Debian 为例：

```bash
# 1. 装 Node.js（NodeSource）
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs git

# 2. 建一个专用用户和目录
sudo useradd -r -m -s /bin/bash guguji || true
sudo git clone https://github.com/Hanice404/GuGuJi-Editor-Pro.git /opt/guguji-editor
sudo chown -R guguji:guguji /opt/guguji-editor
cd /opt/guguji-editor && sudo -u guguji npm install --omit=dev

# 3. 注册为系统服务
sudo cp deploy/guguji-editor.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now guguji-editor
systemctl status guguji-editor --no-pager
```

改端口 / 监听地址就编辑 `/etc/systemd/system/guguji-editor.service` 里的 `Environment=`，改完 `systemctl daemon-reload && systemctl restart guguji-editor`。

不用 systemd 的话，`pm2` 也一样：

```bash
sudo npm i -g pm2
pm2 start server.js --name guguji-editor
pm2 save && pm2 startup
```

---

### 方式三：Docker（一条命令）

仓库里带了 `Dockerfile` 和 `docker-compose.yml`：

```bash
mkdir -p data
docker compose up -d --build
docker compose logs -f
```

容器内默认 `HOST=0.0.0.0`、`PORT=8787`，配置持久化在 `./data/config.json`（对应容器内 `/app/data/config.json`）。
不想用 compose 也可以：

```bash
docker build -t guguji-editor-pro .
docker run -d --name guguji-editor -p 8787:8787 -v "$PWD/data:/app/data" guguji-editor-pro
```

---

### 手机访问 / 局域网

默认只监听回环地址。想让同一局域网里的手机打开，把监听地址放开：

```bash
HOST=0.0.0.0 PORT=8787 node server.js     # Linux / macOS
$env:HOST='0.0.0.0'; node server.js        # PowerShell
```

然后手机访问 `http://<电脑局域网IP>:8787`。此时请务必确认这台机器只在可信网络里 —— 服务本身没有登录鉴权。

---

### 反向代理与 HTTPS

浏览器 → 你的服务器走 HTTPS，服务器 → `open.memobird.cn` 仍然是 HTTP，属于服务端出网，不会有混合内容问题。

Nginx 示例（**建议同时加一道 Basic Auth**，否则任何知道地址的人都能用你的打印机）：

```nginx
server {
    listen 443 ssl http2;
    server_name guguji.example.com;

    ssl_certificate     /etc/letsencrypt/live/guguji.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/guguji.example.com/privkey.pem;

    auth_basic           "GuGuJi";
    auth_basic_user_file /etc/nginx/.htpasswd;   # htpasswd -c /etc/nginx/.htpasswd you

    client_max_body_size 32m;      # 位图走 base64，长内容请求体会比较大
    proxy_read_timeout   60s;

    location / {
        proxy_pass         http://127.0.0.1:8787;
        proxy_set_header   Host $host;
        proxy_set_header   X-Real-IP $remote_addr;
        proxy_set_header   X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header   X-Forwarded-Proto $scheme;
    }
}
```

---

## 首次配置（三步）

打开页面 → 右上角 **⚙ 设置**：

![设置弹窗](docs/screenshot-settings.png)

| 字段 | 从哪来 |
| --- | --- |
| `ak` | 在 [open.memobird.cn](https://open.memobird.cn/user/index) 申请成为开发者后，用户信息里展示的 Access_Key |
| 设备编号 `memobirdID` | 双击咕咕机，机器会吐出一张纸条，上面就是（形如 `fb93bfff504c020a`） |
| 用户标识 `useridentifying` | 自己定一个唯一字符串，用于把设备关联到你的应用 |
| `userID` | 点「账号关联」后自动填回来（来自 `setuserbind` 的 `showapi_userid`） |

填完点 **账号关联**，成功后顶栏会变成「已绑定 · 设备号 · userID xxx」。之后编辑内容 → **发送打印**。

想先不打印、只看看请求长什么样？勾上 **模拟发送**，服务端会把 `endpoint` 和参数（长字段截断）返回给你，不发网络请求。

---

## 配置项

配置落在服务端 `config.json`（可复制 `config.example.json` 起步）：

```json
{
  "ak": "开发者 Access_Key",
  "memobirdID": "设备编号",
  "userID": 1887,
  "useridentifying": "myapp-001",
  "paperWidth": 384
}
```

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `8787` | 监听端口 |
| `HOST` | `127.0.0.1` | 监听地址，`0.0.0.0` 才允许外部访问 |
| `MEMOBIRD_CONFIG` | `<项目目录>/config.json` | 配置文件路径（Docker 里指向挂载卷） |

---

## 打印参数怎么调

| 参数 | 默认 | 说明 |
| --- | --- | --- |
| **阈值** | 160 | 像素亮度高于它算白。字发虚、笔画断 → 调高；照片糊成黑块 → 调低 |
| **浓度** | 标准 | 浅 / 标准 / 深，等价于灰度 gamma 校正，影响抗锯齿边缘的黑白取舍 |
| **抖动** | 关 | Floyd–Steinberg 误差扩散。**照片 / 灰度图**勾上换层次；**纯文字建议不勾**，勾了字边会有麻点 |
| **反相** | 关 | 打出来整张全黑时勾上（不同批次机器 / 纸的点阵极性可能相反） |
| **纸宽** | 384 点 | 58mm 机型即 384 点；其它机型可改 64–1024 |

小字建议别小于 12px（1 点 ≈ 0.125mm，12px 已经接近一毫米高）。

---

## 三种打印模式

| 模式 | 接口 | 说明 |
| --- | --- | --- |
| **图形模式**（默认） | `printpaper` + `P:<1bit BMP base64>` | 完全所见即所得，字号 / 对齐 / 图片 / 表格都保真。位图由浏览器生成 |
| **文本模式** | `printpaper` + `T:<GBK base64>` | 纯文本，用机器自带字体，更「锐利」但没有排版。中文必须 GBK 编码 |
| **网页打印** | `printpaperFromUrl` | 让咕咕机自己去抓网页。官方限制：不能用 AJAX 渲染、图片要绝对路径、CSS 要内联、内容别太大 |

> 官方还有一个 `printpaperFromHtml`（直接发 HTML 源码）。服务端已实现（`POST /api/print` 带 `mode: "html"`），界面没开入口 —— 图形模式还原度更高。

---

## 工作原理

```
编辑区 DOM ──XMLSerializer──▶ <svg><foreignObject> ──栅格化 2×──▶ canvas ──降采样──▶ 灰度
                                                                                  │
                                                    阈值 / Floyd–Steinberg ────────┘
                                                                  │
                                              1bpp 位图 ──▶ BMP(62 字节头) ──▶ base64
                                                                  │
                                                      POST /api/print {mode:image}
                                                                  │
                                                      open.memobird.cn/printpaper
```

几个踩过的坑，也顺手写在这：

- **SVG 按 XML 解析**：`<hr>`、`<br>`、`<img>` 这类空元素必须自闭合，所以用 `XMLSerializer` 序列化 XHTML，而不是拼 `innerHTML`。
- **图片没解码完就量高度**会把图文裁掉 → 出图前先 `await img.decode()`。
- **手机端编辑区是缩放显示的**（CSS `zoom`），直接量高度会拿到缩放后的值 → 测量与序列化都放在离屏隐藏宿主里，永远按真实 384 点计算。
- **BMP 结构**：1bpp、top-down（高度为负）、`bfOffBits = 62`、8 字节调色板，与官方文档里 `P:` 示例的字节结构一致；每行 4 字节对齐。
- **极性问题**：位值 1 = 不喷墨（白），0 = 黑点；若机器反相，界面勾「反相」。
- **浏览器只有 UTF-8 编码器**，`T:` 文本的 GBK 编码只能在服务端做。
- **为什么不是纯前端**：`open.memobird.cn` 是 http 且无 CORS，浏览器直连会被拦；用本地服务代理还能把 `ak` 藏起来。

---

## 服务端接口

| 方法 | 路径 | 作用 |
| --- | --- | --- |
| `GET` | `/api/config` | 读取本地配置（是否已填 ak、设备、userID） |
| `POST` | `/api/config` | 保存配置到 `config.json` |
| `POST` | `/api/bind` | 账号关联（`setuserbind`），成功后自动存 `userID` |
| `POST` | `/api/print` | 打印：`mode` = `image` / `text` / `html` / `url`，支持 `dryRun` |
| `GET` | `/api/status?printcontentid=` | 查打印状态（`getprintstatus`） |
| `GET` | `/api/image?src=` | 远程图片转 data URL（避免 canvas 被跨域污染） |
| `GET` | `/api/health` | 健康检查 |

示例：

```bash
# 模拟发送，只看请求体
curl -X POST http://127.0.0.1:8787/api/print \
  -H 'Content-Type: application/json' \
  -d '{"mode":"text","text":"你好，咕咕机","dryRun":true}'

# 查状态
curl 'http://127.0.0.1:8787/api/status?printcontentid=345784'
```

---

## 安全提醒

- `config.json` 里有你的 `ak`，**已在 `.gitignore` 里排除**，提交前请再确认一次：`git status`。
- 服务默认只监听 `127.0.0.1`。要暴露到公网，请务必加反向代理 + Basic Auth（或内网穿透 + IP 白名单）。
- 谁拿到这个页面，谁就能用你的打印机打印 —— 打印是物理动作，别把没鉴权的实例挂在公网。
- 本项目只是官方开放接口的客户端，不存储、不上传你的内容到任何第三方。

---

## 排错

| 现象 | 原因 / 处理 |
| --- | --- |
| `code=NO_AK` | 设置里没填 ak，或 `config.json` 丢失 |
| `code=0 授权码过期或者非法访问或超出访问限制` | ak 不对，或设备没和这个 ak 关联（先做一次账号关联） |
| `NO_USERID` | 还没账号关联；看日志里的 `showapi_res_error` |
| 打出来整张全黑 | 勾「反相」 |
| 小字断断续续 | 字号别小于 12px；阈值调到 170+；纯文字别勾抖动 |
| 图片打不出来 | 图片必须是页面能显示的 data URL（本工具会自动转好并按纸宽缩放） |
| 提示「已回退到纯文本排版」 | 该浏览器的 `<foreignObject>` 不可用，建议 Chrome / Edge |
| 手机上看不到整张纸 | 确认窗口宽度 < 720px 触发缩放；或手动调小纸宽 |

---

## 目录结构

```
GuGuJi-Editor-Pro/
├─ server.js                  本地服务：静态托管 + 官方接口代理 + GBK 编码 + 配置持久化
├─ public/
│  ├─ index.html              页面结构
│  ├─ styles.css              界面样式（含移动端断点）
│  ├─ app.js                  交互：工具栏 / 草稿 / 预览 / 打印 / 设置
│  └─ render.js               渲染管线：HTML → 灰度 → 1bit → BMP → base64
├─ docs/                      截图与示例
├─ deploy/
│  └─ guguji-editor.service   systemd 单元文件
├─ Dockerfile
├─ docker-compose.yml
├─ config.example.json
└─ package.json
```

---

## 许可

[MIT](LICENSE) © 2026 Hanice404

非官方项目，与咕咕机 / MEMOBIRD 官方无隶属关系；接口能力与限制以[官方接口文档](https://open.memobird.cn/)为准。
