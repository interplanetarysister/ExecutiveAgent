-- Switch the Michelle Rogers executive agent to the live Llama 3.1 8B model.
-- Project: bimmfmydbmooarobilsq (ExecutiveAgent only).
--
-- Root cause found live 2026-11-30: the console agent chat returned 502
-- "The AI service could not be reached" on every message. The Worker's
-- env.AI.run threw AiError 5028: "@cf/meta/infire-llama-3.1-8b-instruct was
-- deprecated on 2026-05-30" — the binding resolves
-- @cf/meta/llama-3.1-8b-instruct to the deprecated infire variant. The
-- account-level Workers AI REST API silently routes the same id to
-- @cf/meta/llama-3.1-8b-fast-v2 (verified: it answered "Hello."), which is
-- why an API-level test passed while the Worker kept failing. The Worker
-- default was changed in the same fix to @cf/meta/llama-3.1-8b-fast-v2
-- (verified live via the temporary /v1/debug-ai route, since removed);
-- this migration moves the registry row to the same model so the console,
-- which displays agent.model, agrees with the Worker. The old model name
-- must not be reintroduced: workersAiModel() passes any "@cf/" value
-- through unchanged.
-- Applied live 2026-11-30.

update executive.agents
set model = '@cf/meta/llama-3.1-8b-fast-v2'
where id = '1b2e2527-9e4f-4d01-a6e9-7a630edee5a4'
  and name = 'Michelle Rogers — Executive Agent';
