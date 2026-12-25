import { createOpenListBridge } from "./openlist-bridge.js"

const TOKEN_KEY = "openlist.desktop.token"
const INKSTONE_URL_KEY = "openlist.desktop.inkstoneUrl"
const windows = document.querySelector("#windows")
const taskItems = document.querySelector("#task-items")
const startMenu = document.querySelector("#start-menu")
let zIndex = 5

const state = {
  token: localStorage.getItem(TOKEN_KEY) || "",
  path: "/",
  canWrite: false,
  windowCount: 0,
}

function authHeaders(extra = {}) {
  return { ...extra, ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}) }
}

async function api(path, options = {}) {
  const response = await fetch(`/api${path}`, {
    ...options,
    headers: authHeaders(options.headers || {}),
  })
  const result = await response.json().catch(() => null)
  if (!response.ok || !result || result.code !== 200) {
    throw new Error(result?.message || `请求失败 (${response.status})`)
  }
  return result.data
}

function createWindow(id, title, content, width = 760) {
  const existing = document.querySelector(`[data-window="${id}"]`)
  if (existing) {
    existing.classList.remove("hidden")
    focusWindow(existing)
    return existing
  }
  const node = document.createElement("section")
  node.className = "window active"
  node.dataset.window = id
  node.style.width = `min(${width}px, calc(100vw - 16px))`
  node.style.left = `${Math.max(12, 14 + (state.windowCount++ % 5) * 28)}vw`
  node.style.top = `${Math.max(12, 8 + (state.windowCount % 5) * 24)}vh`
  node.innerHTML = `
    <header class="titlebar">
      <strong>${escapeHtml(title)}</strong>
      <div class="window-controls">
        <button data-minimize aria-label="最小化">−</button>
        <button class="close" data-close aria-label="关闭">×</button>
      </div>
    </header>
    <div class="window-content">${content}</div>`
  windows.append(node)
  const taskButton = document.createElement("button")
  taskButton.textContent = title
  taskButton.dataset.task = id
  taskButton.addEventListener("click", () => {
    node.classList.toggle("hidden")
    if (!node.classList.contains("hidden")) focusWindow(node)
  })
  taskItems.append(taskButton)
  node.querySelector("[data-close]").addEventListener("click", () => {
    node.remove()
    taskButton.remove()
  })
  node.querySelector("[data-minimize]").addEventListener("click", () => node.classList.add("hidden"))
  node.addEventListener("pointerdown", () => focusWindow(node))
  dragWindow(node)
  focusWindow(node)
  return node
}

function focusWindow(node) {
  document.querySelectorAll(".window").forEach((item) => item.classList.remove("active"))
  node.classList.add("active")
  node.style.zIndex = String(++zIndex)
}

function dragWindow(node) {
  const bar = node.querySelector(".titlebar")
  bar.addEventListener("pointerdown", (event) => {
    if (event.target.closest("button")) return
    const rect = node.getBoundingClientRect()
    const offsetX = event.clientX - rect.left
    const offsetY = event.clientY - rect.top
    bar.setPointerCapture(event.pointerId)
    const move = (next) => {
      node.style.left = `${Math.max(0, Math.min(innerWidth - 100, next.clientX - offsetX))}px`
      node.style.top = `${Math.max(0, Math.min(innerHeight - 100, next.clientY - offsetY))}px`
    }
    const done = () => {
      bar.removeEventListener("pointermove", move)
      bar.removeEventListener("pointerup", done)
    }
    bar.addEventListener("pointermove", move)
    bar.addEventListener("pointerup", done)
  })
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char])
}

function showLogin(container, onLogin) {
  container.innerHTML = `
    <form class="login">
      <h2>连接 OpenList</h2>
      <p class="muted">使用已有 OpenList 账号登录；文件访问遵循账号权限。</p>
      <input name="username" autocomplete="username" placeholder="用户名" required />
      <input name="password" type="password" autocomplete="current-password" placeholder="密码" required />
      <input name="otp_code" inputmode="numeric" autocomplete="one-time-code" placeholder="两步验证码（如已启用）" />
      <button class="primary" type="submit">登录</button>
      <p class="error" role="alert"></p>
    </form>`
  container.querySelector("form").addEventListener("submit", async (event) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const error = container.querySelector(".error")
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" },
        body: JSON.stringify({
          username: form.get("username"),
          password: form.get("password"),
          otp_code: form.get("otp_code"),
        }),
      })
      const result = await response.json()
      if (!response.ok || result?.code !== 200 || !result?.data?.token) {
        throw new Error(result?.message || "登录失败")
      }
      state.token = result.data.token
      localStorage.setItem(TOKEN_KEY, state.token)
      await onLogin()
    } catch (reason) {
      error.textContent = reason.message
    }
  })
}

function openExplorer() {
  const win = createWindow("explorer", "文件资源管理器", "")
  const area = win.querySelector(".window-content")
  if (!state.token) {
    showLogin(area, () => renderExplorer(area))
    return
  }
  renderExplorer(area)
}

async function renderExplorer(area) {
  area.innerHTML = `
    <div class="toolbar">
      <button data-up aria-label="上一级">←</button>
      <button data-refresh aria-label="刷新">⟳</button>
      <div class="pathbar" data-path></div>
      <button data-logout>退出</button>
    </div>
    <div class="items" data-items></div>
    <p class="status" data-status></p>`
  const pathLabel = area.querySelector("[data-path]")
  const items = area.querySelector("[data-items]")
  const status = area.querySelector("[data-status]")
  const load = async () => {
    pathLabel.textContent = state.path
    items.innerHTML = ""
    status.textContent = "正在读取目录…"
    try {
      const data = await api("/fs/list", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: state.path }),
      })
      state.canWrite = Boolean(data.write)
      for (const item of data.content || []) {
        const button = document.createElement("button")
        button.className = "item"
        const icon = item.is_dir ? "📁" : (/\.(md|markdown)$/i.test(item.name) ? "📝" : "📄")
        button.innerHTML = `<span>${icon}</span>${escapeHtml(item.name)}`
        button.addEventListener("click", () => {
          const itemPath = `${state.path.replace(/\/+$/, "")}/${item.name}`.replace(/^$/, "/")
          if (item.is_dir) {
            state.path = itemPath
            load()
          } else if (/\.(md|markdown)$/i.test(item.name)) {
            openMarkdown(itemPath, state.canWrite)
          }
        })
        items.append(button)
      }
      status.textContent = `${data.total ?? (data.content || []).length} 项${data.write ? " · 可写" : " · 只读"}`
    } catch (error) {
      status.textContent = error.message
      if (/unauthorized/i.test(error.message)) {
        localStorage.removeItem(TOKEN_KEY)
        state.token = ""
        showLogin(area, () => renderExplorer(area))
      }
    }
  }
  area.querySelector("[data-up]").addEventListener("click", () => {
    const parts = state.path.split("/").filter(Boolean)
    parts.pop()
    state.path = `/${parts.join("/")}`
    load()
  })
  area.querySelector("[data-refresh]").addEventListener("click", load)
  area.querySelector("[data-logout]").addEventListener("click", () => {
    localStorage.removeItem(TOKEN_KEY)
    state.token = ""
    state.path = "/"
    showLogin(area, () => renderExplorer(area))
  })
  load()
}

async function openMarkdown(filePath, writable) {
  const id = `markdown-${encodeURIComponent(filePath).replaceAll("%", "_")}`
  const win = createWindow(id, filePath.split("/").pop() || "Markdown", `
    <div class="editor-wrap">
      <textarea class="editor" spellcheck="false" aria-label="Markdown 内容"></textarea>
      <div class="save-row">
        <span class="status">${writable ? "保存会写回 OpenList 挂载存储" : "此文件为只读"}</span>
        <button class="primary" data-save ${writable ? "" : "disabled"}>保存</button>
      </div>
      <p class="error" data-error></p>
    </div>`, 820)
  const editor = win.querySelector(".editor")
  const error = win.querySelector("[data-error]")
  if (win.dataset.loaded === "true") return
  win.dataset.loaded = "true"
  try {
    const metadata = await api("/fs/get", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: filePath }),
    })
    const raw = new URL(metadata.raw_url, location.origin)
    if (raw.origin !== location.origin) throw new Error("不支持从外部地址读取此文件")
    const response = await fetch(raw, { headers: authHeaders() })
    if (!response.ok) throw new Error(`读取失败 (${response.status})`)
    editor.value = await response.text()
    win.querySelector("[data-save]").disabled = !writable || metadata.write === false
    win.querySelector(".save-row .status").textContent =
      writable && metadata.write !== false ? "保存会写回 OpenList 挂载存储" : "此文件为只读"
  } catch (reason) {
    error.textContent = reason.message
  }
  win.querySelector("[data-save]").addEventListener("click", async () => {
    error.textContent = ""
    try {
      const response = await fetch("/api/fs/put", {
        method: "PUT",
        headers: authHeaders({
          "Content-Type": "text/plain; charset=utf-8",
          "X-Requested-With": "XMLHttpRequest",
          "File-Path": encodeURIComponent(filePath),
        }),
        body: editor.value,
      })
      const result = await response.json().catch(() => null)
      if (!response.ok || result?.code !== 200) throw new Error(result?.message || `保存失败 (${response.status})`)
      win.querySelector(".save-row .status").textContent = "已保存"
    } catch (reason) {
      error.textContent = reason.message
    }
  })
}

function openInkstone() {
  const win = createWindow("inkstone", "Inkstone", "")
  const area = win.querySelector(".window-content")
  if (!state.token) {
    showLogin(area, () => renderInkstone(area))
    return
  }
  renderInkstone(area)
}

function renderInkstone(area) {
  const bridge = createOpenListBridge({ getToken: () => state.token })
  area.innerHTML = `
    <div class="toolbar">
      <strong>OpenList Markdown</strong>
      <input class="inkstone-url" data-url type="url" aria-label="Inkstone 服务地址"
        placeholder="完整 Inkstone 地址（可选）"
        value="${escapeHtml(localStorage.getItem(INKSTONE_URL_KEY) || "")}" />
      <button data-open>打开完整 Inkstone</button>
    </div>
    <div class="toolbar">
      <button data-up aria-label="上一级">←</button>
      <button data-refresh>读取目录</button>
      <input class="pathbar" data-path value="/" aria-label="OpenList 路径" />
      <button data-logout>退出 OpenList</button>
    </div>
    <div class="items" data-items></div>
    <p class="status" data-status></p>
    <section class="editor-wrap hidden" data-editor>
      <strong data-filename></strong>
      <textarea class="editor" spellcheck="false" aria-label="Markdown 内容"></textarea>
      <div class="save-row">
        <span class="status" data-file-status></span>
        <button class="primary" data-save>保存到 OpenList</button>
      </div>
      <p class="error" data-error></p>
    </section>`
  const urlInput = area.querySelector("[data-url]")
  const pathInput = area.querySelector("[data-path]")
  const items = area.querySelector("[data-items]")
  const status = area.querySelector("[data-status]")
  const editorPane = area.querySelector("[data-editor]")
  const editor = area.querySelector(".editor")
  const saveButton = area.querySelector("[data-save]")
  const fileStatus = area.querySelector("[data-file-status]")
  const error = area.querySelector("[data-error]")
  let selectedPath = ""
  let selectedWritable = false

  const loadDirectory = async () => {
    const path = pathInput.value.trim() || "/"
    items.replaceChildren()
    editorPane.classList.add("hidden")
    status.textContent = "正在读取 OpenList 目录…"
    try {
      const listing = await bridge.list(path)
      pathInput.value = path
      const entries = (listing.content || []).filter(
        (item) => item.is_dir || /\.(md|markdown)$/i.test(item.name),
      )
      for (const item of entries) {
        const button = document.createElement("button")
        button.className = "item"
        button.innerHTML = `<span>${item.is_dir ? "📁" : "📝"}</span>${escapeHtml(item.name)}`
        button.addEventListener("click", async () => {
          const itemPath = `${path.replace(/\/+$/, "")}/${item.name}`
          if (item.is_dir) {
            pathInput.value = itemPath
            await loadDirectory()
            return
          }
          status.textContent = `正在读取 ${item.name}…`
          error.textContent = ""
          editorPane.classList.remove("hidden")
          try {
            const result = await bridge.read(itemPath)
            selectedPath = itemPath
            selectedWritable = result.writable
            editor.value = result.content
            area.querySelector("[data-filename]").textContent = itemPath
            saveButton.disabled = !selectedWritable
            fileStatus.textContent = selectedWritable
              ? "修改将写回此 OpenList 文件"
              : "此 OpenList 文件为只读"
            status.textContent = ""
          } catch (reason) {
            error.textContent = reason.message
            status.textContent = ""
          }
        })
        items.append(button)
      }
      status.textContent = `${entries.length} 个目录或 Markdown 文件 · ${listing.write ? "可写" : "只读"}`
    } catch (reason) {
      status.textContent = reason.message
    }
  }

  area.querySelector("[data-open]").addEventListener("click", () => {
    const value = urlInput.value.trim() || localStorage.getItem(INKSTONE_URL_KEY) || ""
    if (!value) {
      status.textContent = "请先填写完整 Inkstone 的部署地址"
      return
    }
    try {
      const url = new URL(value)
      if (url.protocol !== "https:" && url.hostname !== "localhost") {
        throw new Error("请使用 HTTPS 地址")
      }
      localStorage.setItem(INKSTONE_URL_KEY, url.href.replace(/\/+$/, ""))
      window.open(url.href, "_blank", "noopener,noreferrer")
    } catch (reason) {
      status.textContent = reason.message
    }
  })
  urlInput.addEventListener("change", () => {
    const value = urlInput.value.trim()
    if (value) localStorage.setItem(INKSTONE_URL_KEY, value)
    else localStorage.removeItem(INKSTONE_URL_KEY)
  })
  area.querySelector("[data-refresh]").addEventListener("click", loadDirectory)
  area.querySelector("[data-up]").addEventListener("click", () => {
    const parts = pathInput.value.split("/").filter(Boolean)
    parts.pop()
    pathInput.value = `/${parts.join("/")}`
    loadDirectory()
  })
  area.querySelector("[data-logout]").addEventListener("click", () => {
    localStorage.removeItem(TOKEN_KEY)
    state.token = ""
    showLogin(area, () => renderInkstone(area))
  })
  saveButton.addEventListener("click", async () => {
    if (!selectedPath || !selectedWritable) return
    error.textContent = ""
    try {
      await bridge.write(selectedPath, editor.value)
      fileStatus.textContent = "已保存到 OpenList"
    } catch (reason) {
      error.textContent = reason.message
    }
  })
  pathInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") loadDirectory()
  })
  loadDirectory()
}

function openOpenList() {
  window.open("/?legacy=1", "_blank", "noopener")
}

function launch(name) {
  startMenu.classList.add("hidden")
  if (name === "explorer") openExplorer()
  else if (name === "inkstone") openInkstone()
  else if (name === "openlist") openOpenList()
}

document.querySelectorAll("[data-app]").forEach((button) => {
  button.addEventListener("click", () => launch(button.dataset.app))
})
document.querySelector("#start-button").addEventListener("click", () => startMenu.classList.toggle("hidden"))
document.querySelector("#configure-inkstone").addEventListener("click", () => {
  startMenu.classList.add("hidden")
  openInkstone()
})
document.addEventListener("pointerdown", (event) => {
  if (!event.target.closest("#start-menu, #start-button")) startMenu.classList.add("hidden")
})

const updateClock = () => {
  document.querySelector("#clock").textContent = new Intl.DateTimeFormat("zh-CN", {
    hour: "2-digit", minute: "2-digit",
  }).format(new Date())
}
updateClock()
setInterval(updateClock, 30_000)
