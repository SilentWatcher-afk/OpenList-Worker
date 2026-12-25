export function createOpenListBridge({
  fetchImpl = fetch,
  getToken = () => "",
  getOrigin = () => globalThis.location?.origin || "http://localhost",
} = {}) {
  const headers = (extra = {}) => {
    const token = getToken()
    return {
      ...extra,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      "X-Requested-With": "XMLHttpRequest",
    }
  }

  async function jsonRequest(path, options = {}) {
    const response = await fetchImpl(path, {
      ...options,
      headers: headers(options.headers || {}),
    })
    const result = await response.json().catch(() => null)
    if (!response.ok || !result || result.code !== 200) {
      throw new Error(result?.message || `请求失败 (${response.status})`)
    }
    return result.data
  }

  function assertMarkdownPath(path) {
    if (typeof path !== "string" || !/\.(?:md|markdown)$/i.test(path)) {
      throw new Error("Inkstone 仅支持 Markdown 文件")
    }
  }

  return {
    list(path) {
      return jsonRequest("/api/fs/list", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path }),
      })
    },

    async read(path) {
      assertMarkdownPath(path)
      const metadata = await jsonRequest("/api/fs/get", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path }),
      })
      if (metadata.is_dir) throw new Error("不能把目录作为 Markdown 文件读取")
      if (typeof metadata.raw_url !== "string" || !metadata.raw_url) {
        throw new Error("OpenList 未返回文件读取地址")
      }
      const origin = getOrigin()
      const raw = new URL(metadata.raw_url, origin)
      if (raw.origin !== origin) {
        throw new Error("出于安全原因，不会向外部地址发送 OpenList 登录令牌")
      }
      const response = await fetchImpl(raw, { headers: headers() })
      if (!response.ok) throw new Error(`读取失败 (${response.status})`)
      return { content: await response.text(), writable: metadata.write !== false }
    },

    write(path, content) {
      assertMarkdownPath(path)
      return jsonRequest("/api/fs/put", {
        method: "PUT",
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "File-Path": encodeURIComponent(path),
        },
        body: content,
      })
    },
  }
}
