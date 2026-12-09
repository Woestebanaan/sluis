-- Settings' Models section is AI now, with a switch that is off until it's turned on (PLAN.md M24, "AI"). The saved row moves
-- from "models" to "ai", and a setup that names a chat model keeps AI on, as the agent was before there was a switch.
UPDATE "app_settings"
SET "key" = 'ai',
  "value" = "value" || jsonb_build_object('enabled', coalesce(jsonb_typeof("value" -> 'chat') = 'object', false))
WHERE "key" = 'models'
  AND jsonb_typeof("value") = 'object'
  AND NOT EXISTS (SELECT 1 FROM "app_settings" WHERE "key" = 'ai');
