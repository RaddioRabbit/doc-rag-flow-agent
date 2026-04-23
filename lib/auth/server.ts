import { createServerClient } from "@supabase/ssr"
import { cookies } from "next/headers"
import { NextRequest, NextResponse } from "next/server"

export async function createAuthClient() {
  const cookieStore = await cookies()
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY

  if (!url || !key) {
    throw new Error("NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY must be set")
  }

  return createServerClient(url, key, {
    cookies: {
      getAll() {
        return cookieStore.getAll()
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => {
            cookieStore.set(name, value, options)
          })
        } catch {
          // The `setAll` method may be called in a Server Component where
          // the cookie store is read-only. Swallow the error.
        }
      },
    },
  })
}

export async function getUser() {
  const supabase = await createAuthClient()
  const { data: { user }, error } = await supabase.auth.getUser()
  if (error || !user) return null
  return user
}

export async function requireUser() {
  const user = await getUser()
  if (!user) {
    throw new Error("Unauthorized")
  }
  return user
}

export function unauthorizedResponse(message = "Unauthorized") {
  return NextResponse.json(
    { success: false, error: message },
    { status: 401 }
  )
}

export async function withAuth<T>(
  req: NextRequest,
  handler: (userId: string) => Promise<T>
): Promise<T> {
  const user = await getUser()
  if (!user) {
    return unauthorizedResponse() as unknown as T
  }
  return handler(user.id)
}
