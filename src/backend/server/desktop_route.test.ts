import assert from "node:assert/strict"
import { test } from "node:test"
import app from "../index"

test("legacy query serves the preserved OpenList frontend entry", async () => {
  const requested: string[] = []
  const env = {
    ASSETS: {
      fetch(request: Request) {
        const { pathname } = new URL(request.url)
        requested.push(pathname)
        if (pathname === "/openlist/index.html") {
          return new Response("<!doctype html><title>OpenList</title>", {
            headers: { "content-type": "text/html" },
          })
        }
        return new Response("not found", { status: 404 })
      },
    },
  }

  const response = await app.request(
    "/?legacy=1",
    { headers: { accept: "text/html" } },
    env as any,
  )

  assert.equal(response.status, 200)
  assert.match(await response.text(), /<title>OpenList<\/title>/)
  assert.deepEqual(requested, ["/openlist/index.html"])
  assert.equal(response.headers.get("cache-control"), "no-cache, must-revalidate")
})
