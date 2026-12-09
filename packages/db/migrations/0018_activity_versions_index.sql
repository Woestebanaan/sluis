-- Activity reads the newest versions of all items; without this it sorted every stored version
-- for each page (docs/notes/activity-scale.md).
CREATE INDEX "work_item_versions_valid_from_idx" ON "work_item_versions" USING btree ("valid_from");