/** 最近一次 /api/state 快照，供按钮与实时读数使用。 */
let latestState = null;

// RM2027 测试台前端：所有数据来自模拟器世界模型，不在页面写死演示值。
//
// 接口：/api/state（轮询）、/api/protocol（报文目录）、/api/mqtt/*（注入与循环发送）、
//       /api/demo/*（场景演练）、/api/events（SSE 日志）。

const $ = (id) => document.getElementById(id);

const STAGE_TEXT = ["未开始", "准备阶段", "自检阶段", "比赛进行", "结算中", "已结束"];

let toastTimer = 0;
function toast(message, isError = false) {
  const box = $("toast");
  box.textContent = message;
  box.className = `toast show${isError ? " error" : ""}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    box.className = "toast";
  }, 2600);
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    method: options.method ?? "GET",
    headers: options.body ? { "Content-Type": "application/json" } : undefined,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const text = await response.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }
  if (!response.ok || data.ok === false) {
    throw new Error(data.error ?? `HTTP ${response.status}`);
  }
  return data;
}

// ---------------------------------------------------------------- 状态轮询
let scenarioRunning = false;

function robotLabel(robot) {
  const team = robot.team === 1 ? "红" : "蓝";
  const role = { 1: "英雄", 3: "步兵", 4: "步兵", 7: "哨兵", 8: "飞镖", 9: "雷达" }[robot.role] ?? "机器人";
  return `${team}方 ${robot.robotId} ${role}`;
}

async function refreshState() {
  try {
    const state = await api("/api/state");
    latestState = state;
    const ownerTarget = $("outpost-owner-target");
    if (ownerTarget) {
      const site = $("outpost-site").value;
      const currentOwner = state.outposts[site]?.owner ?? (site === "red" ? 1 : 2);
      ownerTarget.textContent = currentOwner === 1 ? "归蓝方" : "归红方";
    }
    const robotValues = $("robot-values");
    if (robotValues) {
      const selected = Number($("robot-id").value || 0);
      const robot = (state.robots || []).find((item) => item.robotId === selected);
      if (robot) {
        robotValues.textContent = `等级 ${robot.level} · 上限 ${robot.maxHealth} · 当前 ${robot.health}/${robot.maxHealth} · 热量 ${Math.round(robot.maxHeat ?? 0)} · 冷却 ${robot.heatCooldownRate ?? 0}/s · 功率 ${robot.maxPower ?? 0}W`;
      }
    }
    const h42Readout = $("h42-readout");
    if (h42Readout) {
      const heroId = Number($("h42-robot").value || 1);
      const hero = (state.robots || []).find((item) => item.robotId === heroId);
      const status = hero && hero.hero42;
      $("h42-tag").textContent = heroId === 1 ? "红方 1 号重装" : "蓝方 1 号重装";
      if (status) {
        const byText = { assembly: "三级装配", time: "时间到", both: "两者皆可", none: "未解锁" }[status.unlockedBy] ?? "-";
        h42Readout.textContent = `解锁：${status.unlocked ? "是" : "否"}（${byText}）· 剩余 ${status.remainSec}s · 防御 ${status.defenseBuff ? "50%" : "无"} · 工作台 ${status.atWorkbench ? "是" : "否"} · 已装车 ${hero.modular42?.mounted ? "是" : "否"} · 安装成功 ${status.installed ? "是" : "否"} · M=${status.maxBaseDiff} N=${status.maxCpDiff}`;
        $("h42-status").value = status.installed ? "安装成功" : status.unlocked ? (hero.modular42?.mounted ? "已安装待发射" : "已解锁可安装") : "未解锁";
      }
    }
    const bfReadout = $("bf-readout");
    if (bfReadout) {
      const zones = state.zones || {};
      const names = {
        red_outpost: "红方前哨阵地",
        blue_outpost: "蓝方前哨阵地",
        red_base: "红方基地阵地",
        blue_base: "蓝方基地阵地",
      };
      const stateText = { full: "完全控制", temp: "临时控制", none: "无人控制" };
      const teamText = (team) => (team === 1 ? "红方" : team === 2 ? "蓝方" : "无");
      const rows = [];
      for (const key of Object.keys(names)) {
        const zone = zones[key] || {};
        rows.push(
          "<tr><td>" + names[key] + "</td><td>" + teamText(zone.controller) +
          "</td><td>" + (stateText[zone.control] || zone.control) +
          "</td><td>" + (zone.progress ? Number(zone.progress).toFixed(1) + " / 5s" : "—") + "</td></tr>"
        );
      }
      $("bf-table").innerHTML = rows.join("");
      const defense = state.baseDefense || {};
      const outposts = state.outposts || {};
      bfReadout.textContent =
        "基地防御：红 " + (defense.red ? "100%" : "无") + " · 蓝 " + (defense.blue ? "100%" : "无") +
        " ｜ 前哨：红 " + outposts.red.owner + "方 " + outposts.red.health + "血/" + outposts.red.state +
        " · 蓝 " + outposts.blue.owner + "方 " + outposts.blue.health + "血/" + outposts.blue.state;
      const logistics = state.logistics || {};
      const r = logistics.red || {};
      const b = logistics.blue || {};
      $("bf-logistics").textContent =
        "λ 红 " + (r.lambda ?? 1).toFixed(3) + " · 蓝 " + (b.lambda ?? 1).toFixed(3) +
        " ｜ 补给回血 ×λ、远程回血 ×λ、交互带宽 ×λ、图传清晰度 ×λ²";
    }
    const xpTag = $("xp-bound-tag");
    const xpReadout = $("xp-readout");
    if (xpTag && xpReadout) {
      const boundId = state.view.boundRobotId;
      const bound = (state.robots || []).find((item) => item.robotId === boundId);
      xpTag.textContent = `绑定机器人 ${boundId}`;
      if (bound) {
        const MODE = { health: "血量优先", power: "功率优先", cooldown: "冷却优先", burst: "爆发优先" };
        const kind = bound.robotId % 100 === 1 ? "重装（装配体系）" : bound.robotId % 100 === 7 ? "哨兵（视为 1 级）" : "步兵（经验体系）";
        xpReadout.textContent = `${kind} · 等级 ${bound.level} · 经验 ${bound.experience ?? 0} · ${MODE[bound.chassisType] ?? "-"}-${MODE[bound.shooterType] ?? "-"} · 上限 ${bound.maxHealth} · 功率 ${bound.maxPower}W · 热量 ${Math.round(bound.maxHeat ?? 0)} · 冷却 ${bound.heatCooldownRate ?? 0}/s`;
        if (document.activeElement !== $("xp-chassis")) $("xp-chassis").value = bound.chassisType ?? "health";
        if (document.activeElement !== $("xp-shooter")) $("xp-shooter").value = bound.shooterType ?? "cooldown";
      }
    }
    const sceneValues = $("scene-values");
    if (sceneValues) {
      sceneValues.textContent = `红方基地 ${state.baseHealth.red} / 蓝方基地 ${state.baseHealth.blue} · 红方前哨 ${state.outposts.red.health} / 蓝方前哨 ${state.outposts.blue.health}`;
    }

    $("guide-client-id").textContent = String(state.view.boundRobotId);
    $("metric-stage").textContent = STAGE_TEXT[state.stage] ?? String(state.stage);
    $("metric-countdown").textContent = `${state.countdownSec}s`;
    const allyIsRed = state.view.allyTeam === 1;
    $("metric-base-ally").textContent = String(allyIsRed ? state.baseHealth.red : state.baseHealth.blue);
    $("metric-base-enemy").textContent = String(allyIsRed ? state.baseHealth.blue : state.baseHealth.red);
    $("metric-cp").textContent = `${state.control.red} : ${state.control.blue}`;
  const zoneStatus = $("zone-points-status");
  if (zoneStatus) zoneStatus.textContent = `当前 红 ${state.control.red} / 蓝 ${state.control.blue}`;

    const broker = await api("/api/config");
    $("broker-host").value = broker.mqtt.host;
    $("broker-port").value = String(broker.mqtt.port);
    $("guide-mqtt").textContent = `${broker.mqtt.host}:${broker.mqtt.port}`;
    $("guide-udp").textContent = `0.0.0.0:${broker.udpPort}`;

    const clients = broker ? await api("/api/broker/clients") : { clients: [] };
    const list = $("client-list");
    list.innerHTML = "";
    if (clients.clients.length === 0) {
      list.innerHTML = '<span class="empty">等待客户端连接</span>';
    } else {
      for (const id of clients.clients) {
        const chip = document.createElement("span");
        chip.className = "client-chip";
        chip.textContent = id;
        list.append(chip);
      }
    }
    $("client-count").textContent = `${clients.clients.length} 个`;

    const pill = $("broker-pill");
    pill.className = "pill online";
    pill.innerHTML = "<i></i>MQTT 在线";

    const videoPill = $("video-pill");
    if (state.video.running) {
      videoPill.className = "pill online";
      videoPill.innerHTML = "<i></i>图传发送中";
      $("video-status").textContent = "发送中";
    } else {
      videoPill.className = "pill offline";
      videoPill.innerHTML = "<i></i>图传停止";
      $("video-status").textContent = "未启动";
    }

    const select = $("robot-id");
    if (select.options.length === 0) {
      for (const robot of state.robots) {
        const option = document.createElement("option");
        option.value = String(robot.robotId);
        option.textContent = robotLabel(robot);
        select.append(option);
      }
    }
  } catch (err) {
    const pill = $("broker-pill");
    pill.className = "pill offline";
    pill.innerHTML = `<i></i>MQTT 离线`;
    void err;
  }
}

// ---------------------------------------------------------------- 场景按钮
async function post(path, body = {}) {
  try {
    const result = await api(path, { method: "POST", body });
    return result;
  } catch (err) {
    toast(err.message, true);
    return undefined;
  }
}

$("broker-restart").addEventListener("click", async () => {
  const result = await post("/api/broker/restart");
  if (result) toast("Broker 已重启");
});

$("match-reset").addEventListener("click", async () => {
  await post("/api/demo/reset");
  await post("/api/mqtt/schedule/stop-all");
  scenarioRunning = false;
  $("scenario-count").textContent = "0 / 0";
  toast("比赛已重置");
});

$("match-start").addEventListener("click", async () => {
  await post("/api/demo/start");
  toast("已进入比赛中");
});

$("match-pause").addEventListener("click", async () => {
  await post("/api/demo/pause");
  toast("暂停状态已切换");
});

$("scenario-start").addEventListener("click", async () => {
  await post("/api/demo/start");
  scenarioRunning = true;
  $("scenario-count").textContent = "23 / 23";
  toast("推荐场景已启动");
});

$("scenario-stop").addEventListener("click", async () => {
  await post("/api/mqtt/schedule/stop-all");
  scenarioRunning = false;
  $("scenario-count").textContent = "0 / 23";
  toast("已停止全部循环发送");
});

// 基地 / 前哨
$("base-damage").addEventListener("click", async () => {
  const side = $("base-side").value;
  const value = Number($("base-value").value || 0);
  await post("/api/demo/base", { side, value });
  $("scene-status").textContent = `${side === "red" ? "红" : "蓝"}方基地扣 ${value}`;
});

$("base-set").addEventListener("click", async () => {
  const side = $("base-side").value;
  const value = Number($("base-value").value || 0);
  await post("/api/demo/base", { side, action: "set", value });
  $("scene-status").textContent = `${side === "red" ? "红" : "蓝"}方基地设为 ${value}`;
});

$("base-side").addEventListener("change", () => {
  const side = $("base-side").value;
  const value = latestState?.baseHealth?.[side];
  if (value !== undefined) $("base-value").value = String(value);
});

$("outpost-site").addEventListener("change", () => {
  const site = $("outpost-site").value;
  const currentOwner = latestState?.outposts?.[site]?.owner ?? (site === "red" ? 1 : 2);
  const target = $("outpost-owner-target");
  if (target) target.textContent = currentOwner === 1 ? "归蓝方" : "归红方";
});

$("outpost-damage").addEventListener("click", async () => {
  const site = $("outpost-site").value;
  // 服务端只支持 health/destroy/rebuild；按当前血量扣 300
  const current = latestState?.outposts?.[site]?.health ?? 1000;
  const next = Math.max(0, current - 300);
  await post("/api/demo/outpost", { site, action: "health", value: next });
  $("scene-status").textContent = `${site === "red" ? "红方" : "蓝方"}前哨扣 300`;
});

$("outpost-destroy").addEventListener("click", async () => {
  const site = $("outpost-site").value;
  await post("/api/demo/outpost", { site, action: "destroy" });
  $("scene-status").textContent = `${site === "red" ? "红方" : "蓝方"}前哨已击毁`;
});

$("outpost-rebuild").addEventListener("click", async () => {
  const site = $("outpost-site").value;
  const before = latestState?.outposts?.[site]?.owner ?? (site === "red" ? 1 : 2);
  const owner = before === 1 ? 2 : 1;
  await post("/api/demo/outpost", { site, action: "rebuild" });
  $("scene-status").textContent = `${site === "red" ? "红方" : "蓝方"}前哨重建，归属 ${owner === 1 ? "红方" : "蓝方"}，500 血`;
});

// 机器人
async function robotAction(action, extra = {}) {
  const robotId = Number($("robot-id").value);
  const value = Number($("robot-value").value || 0);
  await post("/api/demo/robot", { robotId, action, value, ...extra });
}

$("robot-damage").addEventListener("click", () => robotAction("damage"));
$("robot-heal").addEventListener("click", () => robotAction("heal"));
$("robot-level").addEventListener("click", () => robotAction("level"));
$("robot-ammo").addEventListener("click", () => robotAction("ammo"));
$("robot-module-set").addEventListener("click", () =>
  robotAction("module", { key: $("robot-module").value }),
);
$("robot-toggle-online").addEventListener("click", () => robotAction("online"));

$("robot-heal-all").addEventListener("click", async () => {
  await post("/api/demo/heal-all", {});
  toast("全员已满血");
});

$("robot-respawn").addEventListener("click", async () => {
  await post("/api/demo/respawn", { robotId: Number($("robot-id").value) });
  toast("已复活并满血");
});

// 等级与等级序列
function levelPayload(extra = {}) {
  return {
    robotId: Number($("robot-id").value),
    level: Number($("robot-level").value || 1),
    chassis: $("robot-chassis").value,
    shooter: $("robot-shooter").value,
    ...extra
  };
}

$("robot-buff-add").addEventListener("click", async () => {
  await post("/api/demo/buff", {
    robotId: Number($("robot-id").value),
    type: Number($("robot-buff-type").value),
    level: Number($("robot-buff-level").value),
    maxTime: Number($("robot-buff-time").value)
  });
  $("robot-buff-status").textContent = "已添加";
  toast("增益已下发");
});

$("robot-buff-clear").addEventListener("click", async () => {
  await post("/api/demo/buff", { robotId: Number($("robot-id").value), action: "clear" });
  $("robot-buff-status").textContent = "已清除";
  toast("增益已清除");
});

$("robot-level-apply").addEventListener("click", async () => {
  const result = await post("/api/demo/level", levelPayload());
  if (result?.ok !== false) {
    $("robot-level-status").textContent = `已设为 ${$("robot-level").value} 级`;
    toast("等级已下发");
  }
});

$("robot-level-seq").addEventListener("click", async () => {
  const result = await post("/api/demo/level-sequence", levelPayload({ from: 1, to: 10, stepMs: 800 }));
  if (result?.ok !== false) {
    $("robot-level-status").textContent = "序列播放中：1 → 10";
    toast("等级序列已开始");
  }
});

$("robot-level-stop").addEventListener("click", async () => {
  await post("/api/demo/level-sequence", levelPayload({ action: "stop" }));
  $("robot-level-status").textContent = "序列已停止";
  toast("等级序列已停止");
});

// 阵地控制
$("zone-apply").addEventListener("click", async () => {
  const sites = ["red_outpost", "blue_outpost", "red_base", "blue_base"];
  const zones = {};
  for (const site of sites) {
    zones[site] = {
      controller: Number($(`zone-${site}-controller`).value),
      control: $(`zone-${site}-control`).value,
    };
  }
  await post("/api/demo/control", { zones });
  toast("阵地控制已应用");
});

$("zone-set-points").addEventListener("click", async () => {
  await post("/api/demo/control", {
    controlRed: Number($("zone-red-points").value || 0),
    controlBlue: Number($("zone-blue-points").value || 0)
  });
  toast("控制度已设置");
});

$("zone-clear").addEventListener("click", async () => {
  await post("/api/demo/control", { reset: true });
  toast("累计控制度已清零");
});

// 图传
async function loadVideoSources() {
  try {
    const info = await api("/api/video/sources");
    const select = $("video-file");
    select.innerHTML = "";
    if (info.files.length === 0) {
      const option = document.createElement("option");
      option.value = "";
      option.textContent = `（${info.mediaDir} 里没有媒体文件）`;
      select.append(option);
    }
    for (const name of info.files) {
      const option = document.createElement("option");
      option.value = name;
      option.textContent = name;
      select.append(option);
    }
    if (info.current?.kind) $("video-kind").value = info.current.kind;
    if (info.current?.value && info.current.kind === "screen") $("video-path").value = info.current.value;
  } catch {
    // 服务重启期间忽略
  }
}

function videoRequest() {
  let kind = $("video-kind").value;
  const typed = $("video-path").value.trim();
  const picked = $("video-file").value;
  // 填了自定义路径就按文件来源处理，避免「测试图案」把路径忽略掉
  if (kind === "test" && typed) {
    kind = "file";
    $("video-kind").value = "file";
    $("video-file").disabled = false;
    toast("检测到自定义路径，已切换到「文件」来源");
  }
  const value = kind === "test" ? undefined : typed || picked || undefined;
  return {
    kind,
    value,
    fps: Number($("video-fps").value || 30),
    bitrateKbps: Number($("video-bitrate").value || 4000)
  };
}

$("video-start").addEventListener("click", async () => {
  const result = await post("/api/video/start", videoRequest());
  if (result?.ok) {
    toast("图传开始发送");
  } else if (result) {
    toast(`图传启动失败：${result.error ?? "未知原因"}`, true);
  }
});

$("video-stop").addEventListener("click", async () => {
  await post("/api/video/stop");
  toast("图传已停止");
});

$("video-refresh").addEventListener("click", loadVideoSources);
$("video-kind").addEventListener("change", () => {
  const kind = $("video-kind").value;
  $("video-file").disabled = kind !== "file";
  $("video-path").disabled = kind === "test";
  $("video-path").placeholder = kind === "screen" ? "desktop" : "D:\\videos\\cam.mp4";
});

// ---------------------------------------------------------------- 报文注入
let messages = [];
let current = undefined;

function typeInput(field) {
  if (field.type === "bool") return { type: "checkbox" };
  if (["uint32", "int32", "uint64", "int64", "sint32", "sint64", "float", "double"].includes(field.type)) {
    return { type: "number", step: field.type === "float" || field.type === "double" ? "any" : "1" };
  }
  return { type: "text" };
}

function renderMessage() {
  const select = $("msg-select");
  const message = messages.find((item) => item.name === select.value);
  current = message;
  if (!message) return;

  $("msg-direction").textContent = message.direction === "down" ? "下行" : "上行";
  $("msg-hz").textContent = message.hz ? `${message.hz} Hz` : message.triggered ? "触发式" : "按需";
  $("msg-count").textContent = String(message.fields.length);

  const list = $("msg-fields");
  list.innerHTML = "";
  for (const field of message.fields) {
    const row = document.createElement("div");
    row.className = "field";
    row.innerHTML = `<span>${field.name}${field.repeated ? "[]" : ""}</span><em>${field.type}</em>`;
    list.append(row);
  }

  const form = $("msg-form");
  form.innerHTML = "";
  for (const field of message.fields) {
    const label = document.createElement("label");
    label.textContent = `${field.name}${field.repeated ? " (逗号分隔)" : ""}`;
    const input = document.createElement("input");
    const spec = typeInput(field);
    input.type = spec.type;
    if (spec.step) input.step = spec.step;
    input.id = `field-${field.name}`;
    input.placeholder = field.type;
    label.append(input);
    form.append(label);
  }
  $("send-status").textContent = "就绪";
}

function collectPayload() {
  const payload = {};
  for (const field of current.fields) {
    const input = $(`field-${field.name}`);
    if (!input) continue;
    if (input.type === "checkbox") {
      if (input.checked) payload[field.name] = true;
      continue;
    }
    const raw = input.value.trim();
    if (raw === "") continue;
    if (field.repeated) {
      payload[field.name] = raw
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean)
        .map((part) => (["string"].includes(field.type) ? part : Number(part)));
      continue;
    }
    if (field.type === "string") payload[field.name] = raw;
    else if (field.type === "bytes") {
      const binary = atob(raw);
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
      payload[field.name] = bytes;
    } else if (field.type === "bool") payload[field.name] = raw === "true" || raw === "1";
    else payload[field.name] = Number(raw);
  }
  return payload;
}

async function loadProtocol() {
  try {
    const data = await api("/api/protocol");
    messages = data.messages;
    $("guide-protocol").textContent = `${data.protocol} · ${messages.length} 条`;
    const select = $("msg-select");
    select.innerHTML = "";
    for (const message of messages) {
      const option = document.createElement("option");
      option.value = message.name;
      option.textContent = `${message.name}（${message.direction === "down" ? "下行" : "上行"}）`;
      select.append(option);
    }
    const downMessages = messages.filter((item) => item.direction === "down");
    const cloud = $("scenario-topics");
    cloud.innerHTML = "";
    for (const message of downMessages.slice(0, 16)) {
      const chip = document.createElement("span");
      chip.textContent = message.name;
      cloud.append(chip);
    }
    $("scenario-count").textContent = `0 / ${downMessages.length}`;
    renderMessage();
  } catch (err) {
    $("send-status").textContent = `加载报文目录失败：${err.message}`;
  }
}

$("msg-select").addEventListener("change", renderMessage);

$("send-once").addEventListener("click", async () => {
  if (!current) return;
  try {
    const payload = collectPayload();
    const result = await api("/api/mqtt/publish", {
      method: "POST",
      body: { topic: current.name, payload },
    });
    $("send-status").textContent = `已发送 ${current.name}（${result.bytes} 字节）`;
  } catch (err) {
    $("send-status").textContent = `发送失败：${err.message}`;
  }
});

$("send-loop").addEventListener("click", async () => {
  if (!current) return;
  try {
    const payload = collectPayload();
    const intervalMs = Math.max(20, Number($("send-interval").value || 200));
    await api("/api/mqtt/schedule/start", {
      method: "POST",
      body: { topic: current.name, payload, intervalMs },
    });
    $("send-status").textContent = `循环发送 ${current.name}，间隔 ${intervalMs}ms`;
  } catch (err) {
    $("send-status").textContent = `循环发送失败：${err.message}`;
  }
});

$("send-stop-all").addEventListener("click", async () => {
  try {
    const result = await api("/api/mqtt/schedule/stop-all", { method: "POST", body: {} });
    $("send-status").textContent = `已停止 ${result.stopped} 条循环发送`;
  } catch (err) {
    $("send-status").textContent = `停止失败：${err.message}`;
  }
});

// ---------------------------------------------------------------- 日志
function appendLog(line) {
  const list = $("log-list");
  const entry = document.createElement("div");
  entry.className = "log-entry";
  const match = /^\[(\d{2}:\d{2}:\d{2})\]\s*(.*)$/.exec(line);
  const time = match ? match[1] : "";
  const message = match ? match[2] : line;
  entry.innerHTML = `<time>${time}</time><span class="log-source">SIM</span><span class="log-message"></span>`;
  entry.querySelector(".log-message").textContent = message;
  if (/失败|错误|error/i.test(message)) entry.classList.add("error");
  else if (/停止|重置/.test(message)) entry.classList.add("warning");
  else if (/启动|进入|重启/.test(message)) entry.classList.add("success");
  list.prepend(entry);
  while (list.childElementCount > 200) list.lastElementChild.remove();
}

$("log-clear").addEventListener("click", async () => {
  await post("/api/logs/clear");
  $("log-list").innerHTML = "";
});

function connectLogs() {
  const source = new EventSource("/api/events");
  source.onmessage = (event) => {
    try {
      appendLog(JSON.parse(event.data));
    } catch {
      appendLog(String(event.data));
    }
  };
  source.onerror = () => {
    setTimeout(connectLogs, 3000);
    source.close();
  };
}


// ---------------------------------------------------------------- 量化自检
function statusLabel(status) {
  if (status === "pass") return "通过";
  if (status === "fail") return "不达标";
  return "待采样";
}

function renderChecks(checks) {
  const list = $("check-list");
  list.innerHTML = "";
  for (const item of checks) {
    const row = document.createElement("div");
    row.className = `check-row ${item.status}`;
    row.innerHTML =
      `<span class="check-badge">${statusLabel(item.status)}</span>` +
      `<span class="check-label"></span>` +
      `<span class="check-value"></span>` +
      `<span class="check-detail"></span>`;
    row.querySelector(".check-label").textContent = item.label;
    row.querySelector(".check-value").textContent = item.value;
    row.querySelector(".check-detail").textContent = item.detail;
    list.append(row);
  }
}

function renderUplink(rows) {
  const list = $("uplink-list");
  list.innerHTML = "";
  if (rows.length === 0) {
    list.innerHTML = '<span class="empty">还没有上行报文，操作键鼠或发一条指令试试</span>';
  }
  for (const item of rows) {
    const row = document.createElement("div");
    row.className = "field";
    const violations = item.overRate + item.overSize;
    row.innerHTML =
      `<span>${item.topic}</span>` +
      `<em>${item.hz}Hz / 限 ${item.limitHz}Hz · 峰值 ${item.peakHz}Hz${violations > 0 ? ` · 违规 ${violations}` : ""}</em>`;
    if (violations > 0) row.style.color = "var(--red)";
    list.append(row);
  }
  $("uplink-count").textContent = `${rows.length} 个`;
}

function renderDownlink(rows) {
  const list = $("downlink-list");
  list.innerHTML = "";
  const active = rows.filter((item) => item.staleMs >= 0 && item.staleMs <= 2000);
  for (const item of rows) {
    if (item.staleMs < 0 && item.count === 0) continue;
    const row = document.createElement("div");
    row.className = "field";
    const stale = item.staleMs < 0 ? "未下发" : item.staleMs > 5000 ? `${Math.round(item.staleMs / 1000)}s 未更新` : `${item.hz}Hz`;
    row.innerHTML = `<span>${item.topic}</span><em>${stale} · 累计 ${item.count}</em>`;
    if (item.staleMs > 5000) row.style.color = "var(--amber)";
    list.append(row);
  }
  $("downlink-count").textContent = `${active.length} / ${rows.length} 活跃`;
}

let metricsAutoTimer = 0;
let metricsAutoOn = true;

function stampCheck() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, "0");
  const label = $("check-updated");
  if (label) {
    label.textContent = `上次检测 ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
  }
}

function flashChecks() {
  const list = $("check-list");
  if (!list) return;
  list.classList.remove("flash");
  void list.offsetWidth;
  list.classList.add("flash");
}

async function refreshMetrics(manual = false) {
  try {
    const m = await api("/api/metrics");
    renderChecks(m.checks);
    renderUplink(m.uplink);
    renderDownlink(m.downlink);
    stampCheck();
    if (manual) flashChecks();
    const v = m.video;
    $("metrics-video").textContent = v.running
      ? `图传：${v.targetWidth}×${v.targetHeight} · λ=${Number(v.lambda).toFixed(3)} · 重启 ${v.restarts} 次`
      : `图传：未启动 · 目标 ${v.targetWidth}×${v.targetHeight} · λ=${Number(v.lambda).toFixed(3)}`;
  } catch {
    // 服务重启期间忽略
  }
}

function applyAutoRefresh() {
  if (metricsAutoTimer) {
    clearInterval(metricsAutoTimer);
    metricsAutoTimer = 0;
  }
  const interval = Number($("check-interval").value || 0);
  const button = $("check-auto");
  if (!metricsAutoOn || interval === 0) {
    metricsAutoOn = false;
    button.textContent = "自动刷新：关";
    button.classList.remove("primary");
    return;
  }
  metricsAutoOn = true;
  button.textContent = "自动刷新：开";
  button.classList.add("primary");
  metricsAutoTimer = setInterval(() => void refreshMetrics(), interval);
}

$("check-refresh").addEventListener("click", () => void refreshMetrics(true));
$("check-auto").addEventListener("click", () => {
  metricsAutoOn = !metricsAutoOn;
  applyAutoRefresh();
  if (metricsAutoOn) void refreshMetrics(true);
});
$("check-interval").addEventListener("change", () => {
  metricsAutoOn = Number($("check-interval").value) > 0;
  applyAutoRefresh();
});

$("metrics-reset").addEventListener("click", async () => {
  await post("/api/metrics/reset");
  toast("统计已清零");
  await refreshMetrics();
});
// ---------------------------------------------------------------- 启动
loadProtocol();
refreshState();
setInterval(refreshState, 1000);
refreshMetrics();
loadVideoSources();
applyAutoRefresh();
connectLogs();

void scenarioRunning;

// ---------------------------------------------------------------- 经验 / 性能体系
async function xpPost(action, extra = {}) {
  const boundId = latestState?.view?.boundRobotId ?? Number($("robot-id").value);
  const result = await post("/api/demo/xp", {
    robotId: boundId,
    action,
    amount: Number($("xp-amount").value || 0),
    ...extra,
  });
  $("xp-status").textContent = result?.ok === false ? "失败：" + (result.error ?? "未知") : action + " 已结算";
  toast("经验已结算");
}

$("xp-shot").addEventListener("click", () => xpPost("shot"));
$("xp-damage-robot").addEventListener("click", () => xpPost("damageRobot"));
$("xp-damage-outpost").addEventListener("click", () => xpPost("damageOutpost"));
$("xp-damage-base").addEventListener("click", () => xpPost("damageBase"));
$("xp-kill").addEventListener("click", () =>
  xpPost("kill", { killerLevel: Number($("xp-killer-level").value), victimLevel: Number($("xp-victim-level").value) })
);
$("xp-terrain").addEventListener("click", () => xpPost("terrain"));
$("xp-rune").addEventListener("click", () => xpPost("runeLarge", { aliveInfantry: 2 }));
$("xp-dart").addEventListener("click", () => xpPost("dart", { target: "baseRandomFixed", aliveInfantry: 2 }));
$("xp-apply-performance").addEventListener("click", async () => {
  const boundId = latestState?.view?.boundRobotId ?? Number($("robot-id").value);
  const result = await post("/api/demo/performance", {
    robotId: boundId,
    chassis: $("xp-chassis").value,
    shooter: $("xp-shooter").value,
  });
  $("xp-status").textContent = result?.ok === false ? "失败：" + (result.error ?? "未知") : "性能体系已应用";
});
$("xp-assembly").addEventListener("click", async () => {
  const boundId = latestState?.view?.boundRobotId ?? Number($("robot-id").value);
  const result = await post("/api/demo/assembly", {
    robotId: boundId,
    difficulty: Number($("xp-assembly-difficulty").value),
    firstTime: true,
  });
  $("xp-status").textContent = result?.ok === false ? "失败：" + (result.error ?? "未知") : "装配收益已结算";
});

// ---------------------------------------------------------------- 重装 42mm
async function h42(action) {
  const robotId = Number($("h42-robot").value || 1);
  const result = await post("/api/demo/42mm", { robotId, action });
  $("h42-log").textContent = result?.ok === false ? "失败：" + (result.error ?? "未知") : "已执行：" + action;
  toast(action === "fire" ? "已发射 42mm，安装成功" : "42mm 操作已下发");
}
$("h42-assembly3").addEventListener("click", () => h42("assembly3"));
$("h42-workbench").addEventListener("click", () => h42("workbench"));
$("h42-leave").addEventListener("click", () => h42("leave"));
$("h42-install").addEventListener("click", () => h42("install"));
$("h42-fire").addEventListener("click", () => h42("fire"));
$("h42-uninstall").addEventListener("click", () => h42("uninstall"));
$("h42-reset").addEventListener("click", async () => {
  await h42("leave");
  await post("/api/demo/42mm", { robotId: Number($("h42-robot").value || 1), action: "uninstall" });
  $("h42-log").textContent = "已重置";
});

$("h42-assembly-ok").addEventListener("click", async () => {
  const robotId = Number($("h42-robot").value || 1);
  const difficulty = Number($("h42-difficulty").value || 1);
  const result = await post("/api/demo/assembly", { robotId, difficulty, firstTime: true });
  $("h42-log").textContent = result?.ok === false ? "装配失败（接口）：" + (result.error ?? "") : "成功装配" + difficulty + "级难度";
  toast("成功装配" + difficulty + "级难度");
});
$("h42-assembly-fail").addEventListener("click", async () => {
  const robotId = Number($("h42-robot").value || 1);
  const difficulty = Number($("h42-difficulty").value || 1);
  await post("/api/demo/assembly", { robotId, difficulty, action: "fail" });
  $("h42-log").textContent = "装配失败";
  toast("装配失败", true);
});

// ---------------------------------------------------------------- Origin 流畅度
let perfTimer = 0
async function refreshOriginPerf() {
  try {
    const response = await fetch("/api/origin/perf", { cache: "no-store" })
    const data = await response.json()
    const latest = data.latest || {}
    const readout = $("perf-readout")
    const badge = $("perf-badge")
    const action = $("perf-action")
    if (!readout) return
    if (!latest.at) {
      readout.textContent = "等待 Origin 上报…"
      return
    }
    const age = Math.max(0, Math.round((Date.now() - latest.at) / 1000))
    readout.textContent =
      "流畅度 " + (latest.score ?? 0) + " 分 · " +
      (latest.fps ?? 0) + " fps · 延迟 " + (latest.lagMs ?? 0) + "ms · " +
      "长任务 " + (latest.longTasks ?? 0) + " 次 · 档位 L" + (latest.level ?? 0) +
      " · 图传 1/" + (latest.videoStride ?? 1) + " 帧 · 遥测 " + (latest.mqttBudget ?? 32) +
      " 条/帧 · " + age + "s 前"
    if (badge) {
      badge.textContent = latest.statusText || "—"
      badge.className = "protocol-tag " + ((latest.level ?? 0) >= 2 ? "warn" : "ok")
    }
    if (action) action.textContent = latest.lastAction ? "最近修复：" + latest.lastAction : "最近修复：无"
    const bars = $("perf-bars")
    if (bars) {
      bars.innerHTML = ""
      for (const value of (data.history || []).slice(-40)) {
        const bar = document.createElement("i")
        bar.style.height = Math.max(4, Math.min(100, value)) + "%"
        if (value < 40) bar.className = "low"
        bars.appendChild(bar)
      }
    }
  } catch {
    /* 模拟器离线时忽略 */
  }
}
if (perfTimer) clearInterval(perfTimer)
perfTimer = setInterval(refreshOriginPerf, 1000)
refreshOriginPerf()

// ---------------------------------------------------------------- 战场机制
async function bf(action, payload) {
  const result = await post("/api/demo/" + action, payload);
  $("bf-event").textContent = result?.ok === false ? "失败：" + (result.error ?? "未知") : "已执行：" + action;
}
$("bf-activate").addEventListener("click", () =>
  bf("zone", {
    site: $("bf-site").value,
    team: Number($("bf-team").value),
    seconds: Number($("bf-seconds").value),
  })
);
$("bf-destroy").addEventListener("click", () =>
  bf("outpost", { site: $("bf-outpost").value, action: "destroy", destroyer: Number($("bf-destroyer").value) })
);
$("bf-damage").addEventListener("click", () =>
  bf("base", { side: $("bf-base-side").value, value: 500 })
);
$("bf-reset").addEventListener("click", async () => {
  await post("/api/demo/reset", {});
  await post("/api/demo/start", {});
  $("bf-event").textContent = "已重置阵地";
});
