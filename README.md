# 起源 2027（Origin 2027）

RM2027 赛季自定义选手端（Origin）与本地通信协议模拟器，用于规则验证、协议联调和操作手演练。

## 目录

```
origin-client/   Origin 桌面客户端（Tauri 2 + Rust + Vue 3）
simulator/       本地协议模拟器（MQTT 3333 / UDP 3334 + Web 控制台）
docs/            规则实现说明（含 5.5 经验与性能体系分类）
scripts/         启动与自检脚本
```

## 功能概览

**Origin 客户端**

- 图传：UDP 3334 接收 HEVC，8 字节大端分片头，1400B 包 / 1392B 负载
- 遥测：MQTT 3333 QoS1，订阅 23 条下行主题，客户端 ID = 当前机器人 ID
- HUD：基地/前哨站血量、控制度、经济、能量机关 K/L、机器人状态、热量与弹量
- 重装特殊机制：前 3 分钟 50% 防御徽标；三级装配/时间解锁 42mm；工作台弹窗「按 `\` 安装」；安装成功后系统提示
- 装配结果浮层：成功显示「成功装配 N 级难度」，失败显示「装配失败」
- 演练页：基地/前哨/机器人/等级/增益/42mm/经验与性能体系全部可操作
- 经验与性能体系：步兵经验（表 5-14）、重装装配（表 5-12）、哨兵固定；`infantry-<底盘>-<发射机构>` 细化键

**模拟器**

- 官方 2027 协议编解码（protobuf），MQTT Broker + UDP 图传发送
- 比赛流程：准备/自检/比赛中，经验、等级、复活、能量机关、装配
- 重装 42mm：防御减伤、解锁公式 `max(0, 300 − M/50 − 2N/3)`、工作台、安装/发射判定
- Web 控制台：`http://127.0.0.1:9130/`
- 量化自检脚本：`simulator/scripts/verify-*.ts`

## 环境

- Node.js 20+、pnpm 9+
- Rust 1.8x（stable）、MSVC、WebView2（Windows）
- ffmpeg（图传发送端）

## 快速开始

```bash
# 模拟器
cd simulator
pnpm install
pnpm start                 # 控制台 http://127.0.0.1:9130/

# Origin 客户端
cd origin-client
pnpm install
pnpm tauri build           # 或 pnpm tauri dev
```

Windows 可双击 `scripts/Start-Origin-2027.cmd`，先跑 `scripts/healthcheck.ps1` 检查端口与进程。

## 规则依据

- 规则手册 V1.0.0：5.5 经验及性能体系、5.7.1 重装机器人特殊机制
- 通信协议 V1.0.0（20261029）：32 条消息、MQTT 3333、UDP 3334

## 说明

仓库仅包含源码；`node_modules`、`dist`、`target`、模型权重（`.onnx`）、示例视频与日志均未提交。

## 更新记录

按日期记录每次改动，详见 [CHANGELOG.md](./CHANGELOG.md)。

- **2026-12-05**：5.6 战场机制（阵地控制/基地防御/前哨重建/后勤 λ）与模拟器验收面板；Origin 恢复 EXP 经验条
- **2026-12-03**：AI 流畅度修复面板、模拟器流畅度看板、单实例与 GPU 启动修复、HUD 消息面板移除
- **2026-12-02**：重装 42mm 特殊机制（50% 防御、解锁公式、工作台安装）、装配成功/失败提示
- **2026-11-30**：5.5 经验与性能体系（步兵经验、重装装配、哨兵固定、性能细化键）
