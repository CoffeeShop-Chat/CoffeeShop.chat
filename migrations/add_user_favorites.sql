-- Add user favorites table for marking conversations as favorites

-- Create user_favorites table
CREATE TABLE IF NOT EXISTS user_favorites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  favorite_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMP DEFAULT NOW()
);

-- Create indexes for performance
CREATE INDEX IF NOT EXISTS user_favorites_user_id_idx ON user_favorites(user_id);
CREATE INDEX IF NOT EXISTS user_favorites_composite_idx ON user_favorites(user_id, favorite_user_id);

-- Add unique constraint to prevent duplicate favorites
CREATE UNIQUE INDEX IF NOT EXISTS user_favorites_unique_idx ON user_favorites(user_id, favorite_user_id);
