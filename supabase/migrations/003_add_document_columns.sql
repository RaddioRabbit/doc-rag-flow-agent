-- Add missing columns to documents table for storage integration and error tracking
ALTER TABLE documents
ADD COLUMN IF NOT EXISTS storage_path text,
ADD COLUMN IF NOT EXISTS parsed_path text,
ADD COLUMN IF NOT EXISTS mineru_task_id text,
ADD COLUMN IF NOT EXISTS error_message text;
