-- A terminal's network None is an empty list of addresses since 2026-12-19 (PLAN.md M31, "The
-- network"). The terminals there were, as they're listed: each reached nothing, so the list a
-- kind may still have had goes with it.
UPDATE "terminals" SET "profile" = "profile" || '{"network":"addresses","addresses":[]}'::jsonb WHERE "profile"->>'network' = 'none';
