-- Add images column to chat_messages for persisting referenced image URLs
ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS images jsonb;
