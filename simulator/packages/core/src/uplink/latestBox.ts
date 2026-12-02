// 容量为 1 的「只留最新」信箱。
//
// 上行控制不能用队列：一旦传输慢于 75Hz，队列会把积压的旧帧一帧一帧发出去，
// 操作手感受到的是「输入延迟越拖越大」。正确做法是永远只保留最新一帧，
// 旧的直接覆盖并计数，让监控能看到被合并了多少。

export class LatestBox<T> {
  private value: T | undefined;
  private filled = false;
  private overwritten = 0;

  push(value: T): void {
    if (this.filled) this.overwritten++;
    this.value = value;
    this.filled = true;
  }

  take(): T | undefined {
    if (!this.filled) return undefined;
    const value = this.value;
    this.value = undefined;
    this.filled = false;
    return value;
  }

  clear(): void {
    this.value = undefined;
    this.filled = false;
  }

  /** 当前积压（恒为 0 或 1）。 */
  get size(): number {
    return this.filled ? 1 : 0;
  }

  /** 被覆盖掉的帧数，等价于「有界队列丢了多少旧帧」。 */
  get dropped(): number {
    return this.overwritten;
  }

  resetCounters(): void {
    this.overwritten = 0;
  }
}
