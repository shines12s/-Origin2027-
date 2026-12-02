/**
 * 模拟器演示接口封装：Origin 的「演练」页直接调用运行在本机的模拟器。
 * 地址固定为 127.0.0.1:9130，可用 localStorage 的 origin.simBase 覆盖。
 */

export function simBase(): string {
  try {
    const custom = window.localStorage.getItem('origin.simBase')
    if (custom) return custom.replace(/\/$/, '')
  } catch {
    /* ignore */
  }
  return 'http://127.0.0.1:9130'
}

export interface SimResult<T = unknown> {
  ok: boolean
  status: number
  data: T | string
}

export async function simPost<T = unknown>(path: string, body: Record<string, unknown> = {}): Promise<SimResult<T>> {
  try {
    const response = await fetch(`${simBase()}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    })
    const text = await response.text()
    try {
      return { ok: response.ok, status: response.status, data: JSON.parse(text) as T }
    } catch {
      return { ok: response.ok, status: response.status, data: text }
    }
  } catch (error) {
    return { ok: false, status: 0, data: (error as Error).message }
  }
}

export async function simGet<T = unknown>(path: string): Promise<SimResult<T>> {
  try {
    const response = await fetch(`${simBase()}${path}`)
    const text = await response.text()
    try {
      return { ok: response.ok, status: response.status, data: JSON.parse(text) as T }
    } catch {
      return { ok: response.ok, status: response.status, data: text }
    }
  } catch (error) {
    return { ok: false, status: 0, data: (error as Error).message }
  }
}
