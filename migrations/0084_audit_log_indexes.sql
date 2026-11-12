CREATE INDEX IF NOT EXISTS "audit_action_occurred_index" ON "audit_logs" USING btree ("action","occurred_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "audit_entity_occurred_index" ON "audit_logs" USING btree ("entity_type","occurred_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "audit_actor_occurred_index" ON "audit_logs" USING btree ("actor_id","occurred_at");
