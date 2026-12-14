-- Blink schema. The server stores only encrypted bytes and an expiry time:
-- no sender, no recipient, no IP address, no plaintext metadata.

CREATE TABLE IF NOT EXISTS snaps (
  id          TEXT        PRIMARY KEY,           -- 128-bit random id, base64url
  payload     BYTEA       NOT NULL,              -- IV + AES-GCM ciphertext
  expires_at  TIMESTAMPTZ NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT payload_size CHECK (octet_length(payload) <= 4194304)
);

-- Lets the purge job find expired rows without scanning the table.
CREATE INDEX IF NOT EXISTS snaps_expires_at_idx ON snaps (expires_at);
