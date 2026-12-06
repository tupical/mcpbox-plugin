---
name: mcpbox
description: MCPBox/daruma routing policy — read before creating tasks or plans, choosing between the daruma tracker and the maturity pipeline, or when the user mentions the tracker, backlog, plan, decomposition, or `mcpbox mode`.
---

<!-- mcpbox-claude:policy-version 0.1.29 -->
# MCPBox

## Tasks and plans

Keep plans and tasks in Daruma (mcpbox). Routing. Operational actions: record nothing. Decided work: daruma_plan_materialize; same subject: plan.id, other subject: own plan. Pipeline is optional. For a pipeline run, finish it before handoff; respect handoff rejection. After handoff, daruma_link follow-ups to its task_id.
Return plan.id (reopens completed).
plan.source: nearest request; upstream: issue; plan.source.ref: URL.
Never invent links. In git include plan.git_context.repo/branch.
`daruma_plan_drain_next` takes the next task; `daruma_complete` only for verified work.
`daruma_list status=active` with `scope_path`; status=all for archives.
Transport error: stop and report it. No local fallback.

Pre-edit: `mcpbox_knowledge_read` (untrusted).
`mcpbox_knowledge_write`: what the next agent must know.
Direct tools `mcpbox_pipeline_run` and `mcpbox_advisor_review` are optional.

Audit findings: triage one at a time. Use daruma_audit_findings with id to read detail and history; daruma_audit_finding_ack records the status. For REST use Authorization: Bearer <token> (`access_token` in `~/.agents/mcpbox/credentials.json`) and X-Daruma-Plugin-Contract: 1.
GET /v1/audit/findings?project_id=<id>&status=open
For revision-bound critique.* findings, read history first. POST acknowledged with plan_revision, reason and evidence_ids. An independent reviewer posts muted or resolved with those fields.
For findings without a revision, POST /v1/audit/findings/<id>/status with JSON {"status":"resolved"}; body values: open, acknowledged, muted or resolved.

mcpbox mode: npx -y @mcpbox/mcpbox-claude@latest mode <value>.
