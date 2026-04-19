/**
 * Local Supabase setup script
 * Connects to the new Supabase project and executes:
 * 1. Database schema creation (tables, indexes, RLS)
 * 2. Storage bucket policies for "documents" bucket
 *
 * Usage: node scripts/setup-supabase.js
 */

const postgres = require("postgres")
const { readFileSync } = require("fs")
const { join } = require("path")

const DATABASE_URL = process.env.SUPABASE_Database_URL

if (!DATABASE_URL) {
  console.error("❌ Error: SUPABASE_Database_URL is not set in environment.")
  console.error("   Make sure your .env file contains SUPABASE_Database_URL.")
  process.exit(1)
}

async function run() {
  console.log("🔗 Connecting to Supabase database...\n")

  const sql = postgres(DATABASE_URL, {
    ssl: "require",
    max: 1,
    connect_timeout: 30,
  })

  try {
    const schemaPath = join(__dirname, "..", "supabase", "setup_new_project.sql")
    const schemaSQL = readFileSync(schemaPath, "utf-8")

    console.log("📋 Executing: setup_new_project.sql")
    await sql.unsafe(schemaSQL)
    console.log("   ✅ Tables, indexes, and RLS created successfully.\n")

    const policyPath = join(__dirname, "..", "supabase", "bucket_policy.sql")
    const policySQL = readFileSync(policyPath, "utf-8")

    console.log("📋 Executing: bucket_policy.sql")
    await sql.unsafe(policySQL)
    console.log("   ✅ Storage bucket policies created successfully.\n")

    const tables = await sql`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name IN ('documents', 'chat_sessions', 'chat_messages')
      ORDER BY table_name
    `
    console.log("📊 Verified tables in public schema:")
    for (const row of tables) {
      console.log(`   • ${row.table_name}`)
    }

    const policies = await sql`
      SELECT polname, polcmd
      FROM pg_policy
      WHERE polrelid = 'storage.objects'::regclass
        AND polname LIKE 'documents_%'
      ORDER BY polname
    `
    console.log("\n🔒 Verified storage policies for 'documents' bucket:")
    if (policies.length === 0) {
      console.log("   ⚠️  No policies found. Bucket may not exist yet.")
    } else {
      for (const row of policies) {
        console.log(`   • ${row.polname} (${row.polcmd})`)
      }
    }

    console.log("\n✨ Supabase setup complete! Your new project is ready.")
  } catch (err) {
    console.error("\n❌ Setup failed:", err)
    process.exit(1)
  } finally {
    await sql.end()
  }
}

run()
