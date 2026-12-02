// DOM 事件 → ControlLoop 的适配层。
//
// 这一层只做「事件翻译」，节奏完全交给 ControlLoop：每个 mousemove 只往累加器
// 里加一次增量，键盘只置位/清位，绝不在这里直接发消息。
//
// 两个必须处理的边界：
//   - 左右 Shift/Ctrl 这类同名键要用「按下集合」重算掩码，否则松开其中一个
//     会把另一个也清掉；
//   - 失焦、切后台、退出指针锁定都要补发全零帧，否则服务器认为按键一直按着。

import type { ControlLoop } from "./controlLoop.ts";

/**
 * 默认位序（按 KeyboardEvent.code，即物理键位，不受输入法影响）。
 * 官方不规定位序，改这张表就等于改与车端约定的协议。
 */
export const DEFAULT_KEYMAP: Readonly<Record<string, number>> = Object.freeze({
  KeyW: 0,
  KeyS: 1,
  KeyA: 2,
  KeyD: 3,
  ShiftLeft: 4,
  ShiftRight: 4,
  ControlLeft: 5,
  ControlRight: 5,
  KeyQ: 6,
  KeyE: 7,
  KeyR: 8,
  KeyF: 9,
  KeyG: 10,
  KeyZ: 11,
  KeyX: 12,
  KeyC: 13,
  KeyV: 14,
  KeyB: 15,
});

export interface DomInputOptions {
  loop: ControlLoop;
  target?: Window;
  keymap?: Readonly<Record<string, number>>;
  /** 命中已映射的按键/滚轮时阻止默认行为，默认 true。 */
  preventDefault?: boolean;
  /** 只在指针锁定生效时采集鼠标移动，默认 false。 */
  requirePointerLock?: boolean;
  /** 指针锁定的目标元素（requirePointerLock 为 true 时必填）。 */
  pointerLockElement?: HTMLElement;
  /** 滚轮掩码，默认 1（协议里 mouse_z 负值向后滚）。 */
  wheelStep?: number;
}

/**
 * 绑定键鼠事件，返回解绑函数。
 * 解绑时会顺带 releaseAll()，避免热更新后按键状态残留在服务器侧。
 */
export function attachDomInput(options: DomInputOptions): () => void {
  if (typeof window === "undefined") {
    throw new Error("attachDomInput 只能在浏览器环境使用");
  }

  const { loop } = options;
  const target = options.target ?? window;
  const keymap = options.keymap ?? DEFAULT_KEYMAP;
  const preventDefault = options.preventDefault ?? true;
  const requirePointerLock = options.requirePointerLock ?? false;
  const pointerLockElement = options.pointerLockElement;
  const wheelStep = options.wheelStep ?? 1;

  /** 当前按下的物理键；用集合重算掩码，避免同名键互相清除。 */
  const pressed = new Set<string>();
  let lastClientX: number | null = null;
  let lastClientY: number | null = null;

  const syncMask = (): void => {
    let mask = 0;
    for (const code of pressed) {
      const bit = keymap[code];
      if (bit !== undefined) mask |= 1 << bit;
    }
    loop.setKeyboardValue(mask);
  };

  const isLocked = (): boolean =>
    !requirePointerLock || (pointerLockElement !== undefined && document.pointerLockElement === pointerLockElement);

  const onKeyDown = (event: KeyboardEvent): void => {
    // 长按会持续触发 keydown，掩码已经置位，忽略；输入法组合期间不采集
    if (event.repeat || event.isComposing) return;
    if (keymap[event.code] === undefined) return;
    pressed.add(event.code);
    syncMask();
    if (preventDefault) event.preventDefault();
  };

  const onKeyUp = (event: KeyboardEvent): void => {
    if (keymap[event.code] === undefined) return;
    pressed.delete(event.code);
    syncMask();
    if (preventDefault) event.preventDefault();
  };

  const onMouseMove = (event: MouseEvent): void => {
    if (!isLocked()) return;
    const dx = typeof event.movementX === "number" ? event.movementX : delta(event.clientX, lastClientX);
    const dy = typeof event.movementY === "number" ? event.movementY : delta(event.clientY, lastClientY);
    lastClientX = event.clientX;
    lastClientY = event.clientY;
    if (dx !== 0 || dy !== 0) loop.pushMouse(dx, dy);
  };

  const onMouseDown = (event: MouseEvent): void => {
    const button = toButton(event.button);
    if (button === undefined) return;
    loop.setButton(button, true);
    if (preventDefault) event.preventDefault();
  };

  const onMouseUp = (event: MouseEvent): void => {
    const button = toButton(event.button);
    if (button === undefined) return;
    loop.setButton(button, false);
    if (preventDefault) event.preventDefault();
  };

  const onWheel = (event: WheelEvent): void => {
    if (!isLocked()) return;
    // 协议：mouse_z 负值向后滚
    loop.pushMouse(0, 0, event.deltaY > 0 ? -wheelStep : wheelStep);
    if (preventDefault) event.preventDefault();
  };

  const onContextMenu = (event: Event): void => {
    if (preventDefault) event.preventDefault();
  };

  /** 失焦 / 切后台：清空按下集合，并立刻向服务器补一帧全零。 */
  const release = (): void => {
    pressed.clear();
    lastClientX = null;
    lastClientY = null;
    loop.releaseAll();
  };

  const onVisibilityChange = (): void => {
    if (document.visibilityState === "hidden") release();
  };

  const onPointerLockChange = (): void => {
    if (!isLocked()) release();
  };

  target.addEventListener("keydown", onKeyDown);
  target.addEventListener("keyup", onKeyUp);
  target.addEventListener("mousemove", onMouseMove);
  target.addEventListener("mousedown", onMouseDown);
  target.addEventListener("mouseup", onMouseUp);
  target.addEventListener("wheel", onWheel, { passive: !preventDefault });
  target.addEventListener("contextmenu", onContextMenu);
  target.addEventListener("blur", release);
  document.addEventListener("visibilitychange", onVisibilityChange);
  document.addEventListener("pointerlockchange", onPointerLockChange);

  return () => {
    target.removeEventListener("keydown", onKeyDown);
    target.removeEventListener("keyup", onKeyUp);
    target.removeEventListener("mousemove", onMouseMove);
    target.removeEventListener("mousedown", onMouseDown);
    target.removeEventListener("mouseup", onMouseUp);
    target.removeEventListener("wheel", onWheel);
    target.removeEventListener("contextmenu", onContextMenu);
    target.removeEventListener("blur", release);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    document.removeEventListener("pointerlockchange", onPointerLockChange);
    release();
  };
}

function toButton(button: number): "left" | "right" | "mid" | undefined {
  if (button === 0) return "left";
  if (button === 1) return "mid";
  if (button === 2) return "right";
  return undefined;
}

function delta(current: number, previous: number | null): number {
  return previous === null ? 0 : current - previous;
}
