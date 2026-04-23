import { redirect } from "next/navigation"
import { getUser } from "@/lib/auth/server"

export default async function HomePage() {
  const user = await getUser()
  if (user) {
    redirect("/upload")
  } else {
    redirect("/login")
  }
}
