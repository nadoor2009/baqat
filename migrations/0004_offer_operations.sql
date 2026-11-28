ALTER TABLE offers ADD COLUMN merchant_terms TEXT;
ALTER TABLE offers ADD COLUMN photo_jpeg TEXT;
ALTER TABLE offers ADD COLUMN moderation_reason TEXT;
ALTER TABLE offers ADD COLUMN moderated_by TEXT;
ALTER TABLE merchants ADD COLUMN submitted_at TEXT;
ALTER TABLE merchants ADD COLUMN application_city TEXT;
ALTER TABLE merchants ADD COLUMN application_branch TEXT;

CREATE TABLE offer_moderation_log (
  id INTEGER PRIMARY KEY,
  offer_id TEXT NOT NULL REFERENCES offers(id),
  admin_id TEXT NOT NULL,
  reason TEXT,
  changed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE TRIGGER record_offer_moderation
AFTER UPDATE OF moderation_reason ON offers
WHEN OLD.moderation_reason IS NOT NEW.moderation_reason
BEGIN
  INSERT INTO offer_moderation_log (offer_id, admin_id, reason)
  VALUES (NEW.id, NEW.moderated_by, NEW.moderation_reason);
END;

ALTER TABLE merchants ADD COLUMN review_reason TEXT;
ALTER TABLE merchants ADD COLUMN reviewed_by TEXT;

CREATE TABLE merchant_review_log (
  id INTEGER PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(user_id),
  admin_id TEXT NOT NULL,
  approved INTEGER NOT NULL CHECK (approved IN (0, 1)),
  reason TEXT,
  changed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE TRIGGER record_merchant_review
AFTER UPDATE OF approved ON merchants
WHEN OLD.approved <> NEW.approved AND NEW.reviewed_by IS NOT NULL
BEGIN
  INSERT INTO merchant_review_log (merchant_id, admin_id, approved, reason)
  VALUES (NEW.user_id, NEW.reviewed_by, NEW.approved, NEW.review_reason);
END;
