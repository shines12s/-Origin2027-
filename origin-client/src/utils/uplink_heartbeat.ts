/**
 * 上行自检心跳：让自定义终端在连接后按协议上限发出两类报文，
 * 便于裁判系统 / 模拟器统计上行频率与长度。
 *
 *   - CommonCommand：连接后发一条（cmd_type=0 为空操作），验证「指令 ≤10Hz」；
 *   - CustomControl：1Hz，负载 ≤60 字节，验证「自定义数据 ≤60B」。
 *
 * 失败静默忽略：没连上或非桌面环境时不影响界面。
 */

let started = false
let timer = 0
let sequence = 0

function publish(topic: string, payload: Record<string, unknown>): void {
  const api = (window as unknown as { api?: { mqtt?: { publish?: (data: unknown) => Promise<unknown> } } }).api
  if (!api?.mqtt?.publish) return
  void api.mqtt.publish({ topic, messageType: topic, payload, qos: 1 }).catch(() => undefined)
}

function encodeCustomData(): number[] {
  sequence += 1
  const text = JSON.stringify({ seq: sequence, t: Date.now() % 100000 })
  const bytes = Array.from(new TextEncoder().encode(text))
  return bytes.slice(0, 60)
}

export function startUplinkHeartbeat(): void {
  if (started) return
  started = true

  // 连接后立刻发一条空指令，随后每秒一条自定义数据。
  setTimeout(() => publish('CommonCommand', { cmd_type: 0, param: 0 }), 1500)
  timer = window.setInterval(() => {
    publish('CustomControl', { data: encodeCustomData() })
  }, 1000)
}

export function stopUplinkHeartbeat(): void {
  if (timer) window.clearInterval(timer)
  timer = 0
  started = false
}
