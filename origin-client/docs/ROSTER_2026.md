# 2026 阵容与基地/前哨变更

本文件记录本轮只改 `origin-client-full` 与 `origin-simulator-v2` 的行为。

## 1. 阵容

| 入口 | 类型 | 说明 |
|---|---|---|
| 红/蓝 1 号重装 | `heavy` | 原 1 号英雄 + 2 号工程合并；装配入口迁移到这里 |
| 红/蓝 3、4 号步兵 | `infantry` | 保留 |
| 红/蓝 7 号哨兵 | `sentry` | 保留 |
| 红/蓝 8 号飞镖 | `dart` | 系统入口，飞镖瞄准/发射 |
| 红/蓝 9 号雷达 | `radar` | 系统入口 |
| 红/蓝空中系统 | `air` | 机库 + AIR-01..04 四个演示单元 |

移除：

- 独立 2 号工程入口；
- 5 号步兵入口；
- 旧 6 号无人机入口（改为空中系统）；
- 旧英雄部署模式按钮、`hero-deploy` 动作、部署状态提示和相机切换逻辑；
- 旧空中支援免费时长/付费续时/取消/解除反制入口与定时提醒。

`RoboSelect.yaml` 与 `RobotConfig.yaml` 已同步；`RobotStateManager`、`StatusBar`、`RoboModeSettings`、`MqttCommandPanel`、`PanelWidgetContainer` 均不再显示旧角色。

空中单元编号 `AIR-01..04` 只用于本地展示，不进入官方 `robot_id` 空间。

## 2. 基地与前哨

- 基地初始/上限：`10000`；
- 前哨初始/上限：`1000`；
- 重建：归属切换，当前血量 `500`；
- 前哨状态保存为：

```ts
{
  position: 'red' | 'blue', // 固定物理位置
  owner: 'red' | 'blue' | 'neutral',
  health: number,
  maxHealth: 1000,
  status: OutpostStatus
}
```

物理位置和归属分开保存。`StatusBar` 按 `owner` 显示归属方、颜色和血条比例；`GlobalUnitStatus` 只更新对应位置的血量，不改变物理位置。

模拟器提供：

- GUI “基地 / 前哨演练”卡片；
- `POST /api/demo/outpost`：`{position, action, owner, health}`；
- `POST /api/demo/global-unit`：基地/前哨数值；
- `POST /api/demo/reset`：恢复 `10000/1000` 和红/蓝归属；
- `POST /api/demo/robot`：切换模拟器当前机器人（浏览器角色选择会调用它）。

## 3. 验收记录

- 1920×1080 完整 UI 渲染：4 张地面机器人卡片/方，1 重装、3/4 步兵、7 哨兵；
- 基地 `10000/10000`，前哨 `1000/1000`；
- 模拟器触发重建：红方位置显示“蓝方前哨站 500/1000”；
- 模拟器触发重置：恢复“红方前哨站 1000/1000”；
- 空中系统面板显示机库 `4` 和 `AIR-01..04`；
- 1 号重装按 `K` 打开装配菜单，按 `F` 开始装配；
- 页面文本中不再出现“英雄/工程/无人机/部署/空中支援/免费/续时/解除反制”。
