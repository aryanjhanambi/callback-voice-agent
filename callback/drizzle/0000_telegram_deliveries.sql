CREATE TABLE telegram_deliveries (
  id TEXT PRIMARY KEY NOT NULL,
  source TEXT NOT NULL,
  provider TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'sending', 'sent')),
  updated_at INTEGER NOT NULL
);
