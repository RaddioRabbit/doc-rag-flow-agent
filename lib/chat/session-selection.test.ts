import test from "node:test"
import assert from "node:assert/strict"

import { pickSessionToRestore } from "./session-selection"

test("pickSessionToRestore prefers the previously active session when available", () => {
  const sessions = [
    {
      id: "older",
      updated_at: "2026-04-16T10:00:00.000Z",
      message_count: 3,
    },
    {
      id: "newer",
      updated_at: "2026-04-17T10:00:00.000Z",
      message_count: 0,
    },
  ]

  const restored = pickSessionToRestore(sessions, "older")

  assert.equal(restored?.id, "older")
})

test("pickSessionToRestore falls back to the most recently updated non-empty session", () => {
  const sessions = [
    {
      id: "older-non-empty",
      updated_at: "2026-04-16T10:00:00.000Z",
      message_count: 2,
    },
    {
      id: "newer-empty",
      updated_at: "2026-04-17T10:00:00.000Z",
      message_count: 0,
    },
    {
      id: "newer-non-empty",
      updated_at: "2026-04-17T12:00:00.000Z",
      message_count: 1,
    },
  ]

  const restored = pickSessionToRestore(sessions)

  assert.equal(restored?.id, "newer-non-empty")
})
