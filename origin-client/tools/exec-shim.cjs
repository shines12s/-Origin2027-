// 受限环境预加载：拦掉 vite 用来探测网络映射盘的 `net use`，避免它起子进程。
const cp = require('node:child_process')

const originalExec = cp.exec

cp.exec = function exec(command, options, callback) {
  if (typeof command === 'string' && command.trim().toLowerCase() === 'net use') {
    const cb = typeof options === 'function' ? options : callback
    if (cb) process.nextTick(() => cb(new Error('shim: net use skipped')))
    return { on() {}, kill() {}, unref() {}, stdin: null, stdout: null, stderr: null }
  }
  return originalExec.apply(this, arguments)
}
