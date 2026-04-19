-- =============================================================================
-- Supabase Storage Bucket Policies for "documents" Bucket
-- =============================================================================
-- This script sets up permissive storage policies for the "documents" bucket.
-- The application operates in single-user mode and uses the service role key
-- for backend storage operations (upload, download, delete, list, public URLs).
--
-- Policies allow all operations for both "service_role" and "authenticated"
-- roles to ensure the backend can function without RLS restrictions.
--
-- Prerequisites: The "documents" bucket must already exist.
-- Run this in the Supabase SQL Editor.
-- =============================================================================

-- =============================================================================
-- 1. Enable RLS on the storage.objects table (required for policies to apply)
-- =============================================================================
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;

-- =============================================================================
-- 2. Drop existing policies on storage.objects for the "documents" bucket
--    to avoid conflicts when re-running this script.
-- =============================================================================
DROP POLICY IF EXISTS "documents_service_role_select" ON storage.objects;
DROP POLICY IF EXISTS "documents_service_role_insert" ON storage.objects;
DROP POLICY IF EXISTS "documents_service_role_update" ON storage.objects;
DROP POLICY IF EXISTS "documents_service_role_delete" ON storage.objects;
DROP POLICY IF EXISTS "documents_authenticated_select" ON storage.objects;
DROP POLICY IF EXISTS "documents_authenticated_insert" ON storage.objects;
DROP POLICY IF EXISTS "documents_authenticated_update" ON storage.objects;
DROP POLICY IF EXISTS "documents_authenticated_delete" ON storage.objects;

-- =============================================================================
-- 3. Create policies for service_role (backend operations)
-- =============================================================================

-- Allow service_role to SELECT (download, list, generate public URLs)
CREATE POLICY "documents_service_role_select"
  ON storage.objects
  FOR SELECT
  TO service_role
  USING (bucket_id = 'documents');

-- Allow service_role to INSERT (upload files)
CREATE POLICY "documents_service_role_insert"
  ON storage.objects
  FOR INSERT
  TO service_role
  WITH CHECK (bucket_id = 'documents');

-- Allow service_role to UPDATE (overwrite files)
CREATE POLICY "documents_service_role_update"
  ON storage.objects
  FOR UPDATE
  TO service_role
  USING (bucket_id = 'documents')
  WITH CHECK (bucket_id = 'documents');

-- Allow service_role to DELETE (remove files)
CREATE POLICY "documents_service_role_delete"
  ON storage.objects
  FOR DELETE
  TO service_role
  USING (bucket_id = 'documents');

-- =============================================================================
-- 4. Create policies for authenticated users
-- =============================================================================

-- Allow authenticated users to SELECT (download, list, public URLs)
CREATE POLICY "documents_authenticated_select"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (bucket_id = 'documents');

-- Allow authenticated users to INSERT (upload files)
CREATE POLICY "documents_authenticated_insert"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (bucket_id = 'documents');

-- Allow authenticated users to UPDATE (overwrite files)
CREATE POLICY "documents_authenticated_update"
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (bucket_id = 'documents')
  WITH CHECK (bucket_id = 'documents');

-- Allow authenticated users to DELETE (remove files)
CREATE POLICY "documents_authenticated_delete"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (bucket_id = 'documents');
