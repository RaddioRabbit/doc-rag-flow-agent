import { describe, it, expect, vi } from "vitest"

import { BailianEmbeddings } from "./bailian"

describe("BailianEmbeddings", () => {
  it("embedQuery returns the first vector from the injected embed function", async () => {
    const embedFn = vi.fn().mockResolvedValue([[0.1, 0.2, 0.3]])
    const embeddings = new BailianEmbeddings({ embedFn })

    const vector = await embeddings.embedQuery("hello world")

    expect(embedFn).toHaveBeenCalledWith(["hello world"])
    expect(vector).toEqual([0.1, 0.2, 0.3])
  })

  it("embedQuery throws when the embed function returns nothing", async () => {
    const embedFn = vi.fn().mockResolvedValue([])
    const embeddings = new BailianEmbeddings({ embedFn })

    await expect(embeddings.embedQuery("anything")).rejects.toThrow(
      /returned no vector/
    )
  })

  it("embedDocuments short-circuits on empty input without calling the embed function", async () => {
    const embedFn = vi.fn()
    const embeddings = new BailianEmbeddings({ embedFn })

    const result = await embeddings.embedDocuments([])

    expect(result).toEqual([])
    expect(embedFn).not.toHaveBeenCalled()
  })

  it("embedDocuments forwards the entire batch to the embed function", async () => {
    const expected = [
      [0.1, 0.2],
      [0.3, 0.4],
      [0.5, 0.6],
    ]
    const embedFn = vi.fn().mockResolvedValue(expected)
    const embeddings = new BailianEmbeddings({ embedFn })

    const result = await embeddings.embedDocuments(["a", "b", "c"])

    expect(embedFn).toHaveBeenCalledWith(["a", "b", "c"])
    expect(result).toEqual(expected)
  })

  it("uses model and dimension overrides when provided", () => {
    const embeddings = new BailianEmbeddings({
      model: "custom-model",
      dimension: 1024,
      embedFn: vi.fn(),
    })

    expect(embeddings.model).toBe("custom-model")
    expect(embeddings.dimension).toBe(1024)
  })

  it("falls back to environment-provided defaults", () => {
    const embeddings = new BailianEmbeddings({ embedFn: vi.fn() })

    expect(typeof embeddings.model).toBe("string")
    expect(embeddings.model.length).toBeGreaterThan(0)
    expect(embeddings.dimension).toBeGreaterThan(0)
  })
})
