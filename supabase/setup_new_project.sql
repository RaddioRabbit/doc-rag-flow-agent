-- =============================================================================
-- Supabase New Project Setup Script
-- =============================================================================
-- This script creates all database tables, indexes, and RLS settings for
-- migrating to a new Supabase project. It merges all historical migrations
-- (001_initial_schema, 002_add_message_images, 003_add_document_columns)
-- into a single idempotent setup script.
--
-- Run this in the Supabase SQL Editor.
-- =============================================================================

-- =============================================================================
-- 1. documents table
-- =============================================================================
CREATE TABLE IF NOT EXISTS documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  filename text NOT NULL,
  file_type text NOT NULL,
  status text NOT NULL DEFAULT 'parsing',
  parsed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  last_accessed_at timestamptz,
  chunk_count integer,
  is_deleted boolean NOT NULL DEFAULT false,
  -- Added in 003_add_document_columns
  storage_path text,
  parsed_path text,
  mineru_task_id text,
  error_message text
);

-- =============================================================================
-- 2. chat_sessions table
-- =============================================================================
CREATE TABLE IF NOT EXISTS chat_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  title text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  is_deleted boolean NOT NULL DEFAULT false
);

-- =============================================================================
-- 3. chat_messages table
-- =============================================================================
CREATE TABLE IF NOT EXISTS chat_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
  role text NOT NULL,
  content text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Added in 002_add_message_images
  images jsonb
);

-- =============================================================================
-- 4. Indexes
-- =============================================================================
CREATE INDEX IF NOT EXISTS idx_documents_is_deleted ON documents(is_deleted);
CREATE INDEX IF NOT EXISTS idx_documents_updated_at ON documents(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_chat_sessions_document_id ON chat_sessions(document_id);
CREATE INDEX IF NOT EXISTS idx_chat_messages_session_id ON chat_messages(session_id);

-- =============================================================================
-- 5. Row Level Security (RLS)
-- =============================================================================
-- Single-user mode: RLS is disabled on all tables.
-- The application uses a service role key for backend operations.
-- =============================================================================
ALTER TABLE documents DISABLE ROW LEVEL SECURITY;
ALTER TABLE chat_sessions DISABLE ROW LEVEL SECURITY;
ALTER TABLE chat_messages DISABLE ROW LEVEL SECURITY;
