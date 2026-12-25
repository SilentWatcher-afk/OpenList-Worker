import assert from "node:assert/strict"
import { test } from "node:test"
import { createOpenListBridge } from "./openlist-bridge.js"

const json = (data, status = 200, message = "ok") =>
  new Response(JSON.stringify({ code: status, data, message }), {
    status,
    headers: { "Content-Type": "application/json" },
  })

test("lists the requested OpenList path with the current user's bearer token", async () => {
  const calls = []
  const bridge = createOpenListBridge({
    getToken: () => "session-token",
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), init })
      return json({ content: [{ name: "notes.md", is_dir: false }], write: true })
    },
  })

  const result = await bridge.list("/docs")

  assert.equal(result.content[0].name, "notes.md")
  assert.equal(calls[0].url, "/api/fs/list")
  assert.equal(calls[0].init.headers.Authorization, "Bearer session-token")
  assert.deepEqual(JSON.parse(calls[0].init.body), { path: "/docs" })
})

test("reads Markdown content and reports the server's write permission", async () => {
  const calls = []
  const bridge = createOpenListBridge({
    getToken: () => "session-token",
    fetchImpl: async (url, init = {}) => {
      calls.push({ url: String(url), init })
      if (String(url) === "/api/fs/get") {
        return json({
          is_dir: false,
          raw_url: "/api/d/docs/note.md",
          write: false,
        })
      }
      return new Response("# read only")
    },
  })

  const result = await bridge.read("/docs/note.md")

  assert.deepEqual(result, { content: "# read only", writable: false })
  assert.equal(calls[1].init.headers.Authorization, "Bearer session-token")
})

test("does not send an OpenList token to an external raw URL", async () => {
  let calls = 0
  const bridge = createOpenListBridge({
    fetchImpl: async () => {
      calls += 1
      return json({
        is_dir: false,
        raw_url: "https://files.example.test/note.md",
        write: true,
      })
    },
  })

  await assert.rejects(
    bridge.read("/note.md"),
    /不会向外部地址发送 OpenList 登录令牌/,
  )
  assert.equal(calls, 1)
})

test("rejects file metadata without a raw read URL", async () => {
  const bridge = createOpenListBridge({
    fetchImpl: async () => json({ is_dir: false, write: true }),
  })

  await assert.rejects(bridge.read("/docs/note.md"), /未返回文件读取地址/)
})

test("refuses non-Markdown file reads and writes", async () => {
  let calls = 0
  const bridge = createOpenListBridge({
    fetchImpl: async () => {
      calls += 1
      return json({})
    },
  })

  await assert.rejects(bridge.read("/docs/private.txt"), /仅支持 Markdown/)
  assert.throws(() => bridge.write("/docs/private.txt", "text"), /仅支持 Markdown/)
  assert.equal(calls, 0)
})

test("saves Markdown content to its OpenList mount path", async () => {
  const calls = []
  const bridge = createOpenListBridge({
    getToken: () => "session-token",
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), init })
      return json(null)
    },
  })

  await bridge.write("/docs/note.md", "# saved")

  assert.equal(calls[0].url, "/api/fs/put")
  assert.equal(calls[0].init.method, "PUT")
  assert.equal(calls[0].init.headers["File-Path"], "%2Fdocs%2Fnote.md")
  assert.equal(calls[0].init.body, "# saved")
  assert.equal(calls[0].init.headers.Authorization, "Bearer session-token")
})

test("writes to the OpenList path and surfaces permission failures", async () => {
  const calls = []
  const bridge = createOpenListBridge({
    getToken: () => "session-token",
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), init })
      return json(null, 403, "Permission denied")
    },
  })

  await assert.rejects(
    bridge.write("/docs/note one.md", "# update"),
    /Permission denied/,
  )
  assert.equal(calls[0].url, "/api/fs/put")
  assert.equal(calls[0].init.method, "PUT")
  assert.equal(calls[0].init.headers["File-Path"], "%2Fdocs%2Fnote%20one.md")
  assert.equal(calls[0].init.body, "# update")
  assert.equal(calls[0].init.headers.Authorization, "Bearer session-token")
})
