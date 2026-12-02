# OriginClient 在 Ubuntu 24.04 中的安装与环境配置教程

项目地址：<https://github.com/movoQAQ/OriginClient>

OriginClient 使用 **Tauri 2 + Vue 3 + Rust**，支持 Ubuntu 22.04 及以上版本。Ubuntu 24.04 可以直接进行原生编译和运行。

需要注意一个仓库自身的问题：

- 开源仓库没有提供 `UDP-MQTT Server/proto/messages.proto`
- `package.json` 中的 `predev` 和 `prebuild` 会默认调用协议生成脚本
- 因此直接执行 `npm run tauri dev` 可能报找不到 `messages.proto`
- 仓库已经提供预生成的 `src/generated/mqtt-proto.json`，普通使用时可以跳过协议生成步骤

---

## 1. 安装 Ubuntu 系统依赖

```bash
sudo apt update

sudo apt install -y \
  git curl wget file ca-certificates \
  build-essential pkg-config patchelf \
  xz-utils tar unzip netcat-openbsd \
  libssl-dev \
  libwebkit2gtk-4.1-dev \
  libgtk-3-dev \
  libsoup-3.0-dev \
  libjavascriptcoregtk-4.1-dev \
  libayatana-appindicator3-dev \
  libxdo-dev \
  librsvg2-dev \
  libglib2.0-dev \
  python3 python3-pip python3-venv
```

检查关键依赖：

```bash
pkg-config --modversion webkit2gtk-4.1
pkg-config --modversion gtk+-3.0
pkg-config --modversion libsoup-3.0
g++ --version
```

---

## 2. 安装 Node.js 20

建议使用 `nvm` 管理 Node.js，不建议直接使用 Ubuntu 软件源中的旧版 Node.js。

安装 `nvm`：

```bash
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.4/install.sh | bash
```

如果使用 zsh：

```bash
source ~/.zshrc
```

如果使用 bash：

```bash
source ~/.bashrc
```

安装并使用 Node.js 20：

```bash
nvm install 20
nvm use 20
nvm alias default 20
```

检查版本：

```bash
node --version
npm --version
```

建议满足：

```text
Node.js: v20.x.x
npm: 10.x 或更高
```

---

## 3. 安装 Rust

```bash
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
```

安装界面中选择默认安装：

```text
1
```

加载 Rust 环境：

```bash
source "$HOME/.cargo/env"
```

设置并更新 stable 工具链：

```bash
rustup default stable
rustup update stable
```

检查：

```bash
rustc --version
cargo --version
```

---

## 4. 下载 OriginClient

```bash
cd ~
git clone https://github.com/movoQAQ/OriginClient.git
cd OriginClient
```

安装前端依赖：

```bash
npm ci --no-audit --no-fund
```

检查 Tauri CLI：

```bash
npx tauri --version
```

---

## 5. 解决缺少 messages.proto 的问题

项目中的 `package.json` 包含：

```json
"predev": "npm run generate:mqtt-proto",
"prebuild": "npm run generate:mqtt-proto"
```

协议生成脚本固定读取：

```text
UDP-MQTT Server/proto/messages.proto
```

但开源仓库没有附带这个文件。

仓库已经提供：

```text
src/generated/mqtt-proto.json
```

因此，仅运行当前已有协议时，可以跳过 `predev` 和 `prebuild`。

### 方法一：启动时跳过 npm 生命周期钩子

推荐使用：

```bash
npm_config_ignore_scripts=true npm run tauri -- dev
```

开启完整调试日志：

```bash
npm_config_ignore_scripts=true \
ORIGIN_LOG=debug \
npm run tauri -- dev
```

只查看 UDP 模块日志：

```bash
npm_config_ignore_scripts=true \
ORIGIN_LOG=origin_client_rust_version_lib::udp_bridge=debug \
npm run tauri -- dev
```

### 方法二：永久删除 predev 和 prebuild

确定不需要修改 MQTT protobuf 协议时，可以执行：

```bash
npm pkg delete scripts.predev
npm pkg delete scripts.prebuild
```

之后可以直接运行：

```bash
npm run tauri -- dev
```

该操作只修改本地 `package.json`。

---

## 6. 首次启动

```bash
cd ~/OriginClient

npm_config_ignore_scripts=true \
ORIGIN_LOG=info \
npm run tauri -- dev
```

首次启动会编译：

- Vue 前端
- Tauri Rust 后端
- 项目内置的 libde265 C++ H.265 解码器

程序启动后默认进入全屏界面。

按下：

```text
P
```

打开客户端配置菜单。

---

## 7. 配置 Ubuntu 有线网络

OriginClient 默认网络参数：

| 功能 | 默认参数 |
|---|---|
| MQTT Broker | `mqtt://192.168.12.1:3333` |
| MQTT TCP 端口 | `3333` |
| UDP 本地监听地址 | `0.0.0.0` |
| UDP 视频端口 | `3334` |
| UDP 编码 | 自动识别 |
| 本地 MQTT Broker | `1883` |

假设机器人端或服务器地址为：

```text
192.168.12.1
```

Ubuntu 有线网卡可以设置为：

```text
192.168.12.2/24
```

不能把电脑和服务器都设置成 `192.168.12.1`，否则会发生 IP 冲突。

### 使用 nmcli 设置静态 IP

查看连接名称：

```bash
nmcli connection show
```

假设连接名称是：

```text
Wired connection 1
```

执行：

```bash
sudo nmcli connection modify "Wired connection 1" \
  ipv4.method manual \
  ipv4.addresses 192.168.12.2/24 \
  ipv4.gateway "" \
  ipv4.dns "" \
  ipv4.never-default yes
```

重新启用连接：

```bash
sudo nmcli connection down "Wired connection 1"
sudo nmcli connection up "Wired connection 1"
```

检查：

```bash
ip -4 addr
ip route
ping -c 3 192.168.12.1
```

`ipv4.never-default yes` 可以防止机器人有线网络抢占 Wi-Fi 的默认路由，适合：

- Wi-Fi 用于连接互联网
- 有线网卡用于连接机器人、交换机、雷达或图传服务器

---

## 8. 配置 MQTT

打开客户端后：

```text
按 P → 网络
```

配置：

```text
服务器 IP：192.168.12.1
MQTT 端口：3333
Broker URL：mqtt://192.168.12.1:3333
用户名：按服务端配置
密码：按服务端配置
```

修改服务器 IP 或端口后，需要重新连接 MQTT。

测试 MQTT 端口：

```bash
nc -vz 192.168.12.1 3333
```

成功时一般会显示：

```text
succeeded
```

如果连接失败，检查：

```bash
ping -c 3 192.168.12.1
ss -tnp
sudo ufw status
```

---

## 9. 配置 UDP 图传

客户端中选择：

```text
视频源：UDP
监听地址：0.0.0.0
监听端口：3334
编码：自动检测
```

`0.0.0.0:3334` 的含义是：

- OriginClient 在本机所有网卡上监听 UDP 3334 端口
- 它不是图传服务器的地址

机器人或图传发送端应配置：

```text
目标 IP：192.168.12.2
目标端口：3334
```

即：

```text
图传发送端 → Ubuntu 电脑实际静态 IP:3334
```

如果发送端明确使用 H.265，可以在客户端中选择：

```text
H.265
```

当前项目主要支持：

- MJPEG
- H.265 / HEVC
- 自动检测

H.264 前端解码已被移除。

### 开放防火墙

```bash
sudo ufw allow 3334/udp
```

如需本地 MQTT Broker：

```bash
sudo ufw allow 1883/tcp
```

### 检查 UDP 监听

```bash
ss -lunp | grep 3334
```

### 抓包检查

```bash
sudo tcpdump -ni any udp port 3334
```

判断方法：

#### tcpdump 完全没有数据

可能原因：

- 图传发送目标 IP 配错
- 图传发送目标端口配错
- 交换机或网线问题
- 机器人和电脑不在同一子网
- 图传发送服务没有启动

#### tcpdump 有数据，但客户端没有画面

重点检查：

- 视频编码是否为 H.265 或 MJPEG
- 客户端编码模式是否正确
- H.265 是否存在关键帧
- 图传分包协议是否与 OriginClient 匹配
- 后端解码日志是否报错

使用调试日志：

```bash
cd ~/OriginClient

npm_config_ignore_scripts=true \
ORIGIN_LOG=debug \
npm run tauri -- dev
```

---

## 10. 配置 AI 检测服务

仓库根目录包含：

```text
SharkVisionLiteServer-open-source-v1.0.0-20260519.zip
```

进入项目目录：

```bash
cd ~/OriginClient
```

解压：

```bash
unzip SharkVisionLiteServer-open-source-v1.0.0-20260519.zip
```

重命名：

```bash
mv SharkVisionLiteServer "AI Server"
```

创建 Python 虚拟环境：

```bash
python3 -m venv "AI Server/.venv"
```

激活环境：

```bash
source "AI Server/.venv/bin/activate"
```

升级 pip 并安装依赖：

```bash
python -m pip install --upgrade pip wheel
python -m pip install -r "AI Server/requirements.txt"
```

退出虚拟环境：

```bash
deactivate
```

最终目录结构应类似：

```text
OriginClient/
├── package.json
├── src/
├── src-tauri/
└── AI Server/
    ├── README.md
    ├── requirements.txt
    ├── server/
    │   ├── Server.py
    │   └── pipe_server.py
    └── model/
        ├── armor.onnx
        └── car.onnx
```

推荐直接把 AI 服务放在：

```text
~/OriginClient/AI Server
```

这样可以避免仓库中不同 AI 路径环境变量命名不一致的问题。

启动客户端后：

```text
设置 → 外置 AI 检测服务 → 启动
```

AI 服务在 Linux 下主要使用：

- Python 独立进程
- Unix Domain Socket
- 共享内存传输图像帧
- ONNX 模型执行推理

---

## 11. 编译 Release 可执行文件

只生成 Linux 可执行文件：

```bash
cd ~/OriginClient

npm_config_ignore_scripts=true \
npm run tauri -- build --no-bundle
```

输出位置：

```text
src-tauri/target/release/OriginClientRustVersion
```

运行：

```bash
./src-tauri/target/release/OriginClientRustVersion
```

---

## 12. 构建 deb 或 AppImage

```bash
cd ~/OriginClient

npm_config_ignore_scripts=true \
npm run tauri -- build
```

Tauri 会尝试生成 Linux 安装包，例如：

- `.deb`
- AppImage

具体输出通常位于：

```text
src-tauri/target/release/bundle/
```

查看：

```bash
find src-tauri/target/release/bundle -maxdepth 3 -type f
```

---

## 13. 使用仓库自带 Linux 构建脚本

仓库提供：

```bash
bash scripts/build-linux-client.sh
```

CPU 版本：

```bash
VARIANT=cpu bash scripts/build-linux-client.sh
```

跳过 apt 依赖安装：

```bash
SKIP_DEPS=1 bash scripts/build-linux-client.sh
```

但是，该脚本内部仍会调用正常的 Tauri build 流程，可能触发缺少 `messages.proto` 的问题。

因此更推荐优先使用：

```bash
npm_config_ignore_scripts=true \
npm run tauri -- build --no-bundle
```

---

## 14. 常用启动命令

### 普通开发运行

```bash
cd ~/OriginClient

npm_config_ignore_scripts=true \
ORIGIN_LOG=info \
npm run tauri -- dev
```

### 完整调试日志

```bash
cd ~/OriginClient

npm_config_ignore_scripts=true \
ORIGIN_LOG=debug \
npm run tauri -- dev
```

### 只查看 UDP 模块日志

```bash
cd ~/OriginClient

npm_config_ignore_scripts=true \
ORIGIN_LOG=origin_client_rust_version_lib::udp_bridge=debug \
npm run tauri -- dev
```

### Release 运行

```bash
cd ~/OriginClient

./src-tauri/target/release/OriginClientRustVersion
```

---

## 15. 推荐的实际联机配置

```text
Ubuntu 有线网卡：192.168.12.2/24
机器人或服务器：192.168.12.1
MQTT Broker：mqtt://192.168.12.1:3333
UDP 图传发送目标：192.168.12.2:3334
OriginClient UDP 监听：0.0.0.0:3334
视频编码：auto 或 h265
AI Server：~/OriginClient/AI Server
```

---

## 16. 快速故障排查

### npm install 报错

检查：

```bash
node --version
npm --version
```

建议：

```text
Node.js 20
npm 10+
```

清理并重新安装：

```bash
rm -rf node_modules
npm cache verify
npm ci --no-audit --no-fund
```

### 找不到 messages.proto

使用：

```bash
npm_config_ignore_scripts=true npm run tauri -- dev
```

或者删除钩子：

```bash
npm pkg delete scripts.predev
npm pkg delete scripts.prebuild
```

### WebKitGTK 找不到

检查：

```bash
pkg-config --modversion webkit2gtk-4.1
```

安装：

```bash
sudo apt install libwebkit2gtk-4.1-dev
```

### Rust 编译找不到 C++ 编译器

安装：

```bash
sudo apt install build-essential
```

检查：

```bash
g++ --version
```

### MQTT 连接不上

```bash
ping -c 3 192.168.12.1
nc -vz 192.168.12.1 3333
```

### UDP 没有画面

```bash
ss -lunp | grep 3334
sudo tcpdump -ni any udp port 3334
```

### 程序启动后黑屏或白屏

使用调试模式启动：

```bash
npm_config_ignore_scripts=true \
ORIGIN_LOG=debug \
npm run tauri -- dev
```

同时检查终端中的：

- Vue 编译错误
- Tauri IPC 错误
- WebKitGTK 错误
- Rust panic
- 配置文件读取错误

---

## 17. 一键安装命令汇总

```bash
sudo apt update

sudo apt install -y \
  git curl wget file ca-certificates \
  build-essential pkg-config patchelf \
  xz-utils tar unzip netcat-openbsd \
  libssl-dev \
  libwebkit2gtk-4.1-dev \
  libgtk-3-dev \
  libsoup-3.0-dev \
  libjavascriptcoregtk-4.1-dev \
  libayatana-appindicator3-dev \
  libxdo-dev \
  librsvg2-dev \
  libglib2.0-dev \
  python3 python3-pip python3-venv

curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.4/install.sh | bash
source ~/.bashrc

nvm install 20
nvm use 20
nvm alias default 20

curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
source "$HOME/.cargo/env"

rustup default stable
rustup update stable

cd ~
git clone https://github.com/movoQAQ/OriginClient.git
cd OriginClient

npm ci --no-audit --no-fund

npm_config_ignore_scripts=true \
ORIGIN_LOG=info \
npm run tauri -- dev
```
