---
name: mcpbox-mine
description: Show project tasks in progress or in review.
---

The user invoked `/mcpbox:mine`.

## Steps

1. Resolve project as in `/mcpbox:tasks`.
2. `daruma_list project_id=<resolved> status="in_progress,in_review" limit=30`.
3. Render the same compact table as `/mcpbox:tasks`, titled `## Project tasks in progress or in review — <N>`. These are project-wide tasks, not necessarily claimed by this session. If the response has more pages, say so.
4. If empty: "No project tasks in progress or in review." On error, print it verbatim. Read-only.
