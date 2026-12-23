---
name: unrift-context
description: Retrieve relevant project context, requirements, rules, skills, decisions, and handoffs before work.
---

# Unrift Context

Use the authenticated UNRIFT MCP server. Call `unrift_search` to discover context-related tools and find operations by keyword; inspect actual available tool names if a host namespaces them. Search for the current project using `project.discover`, then use `project.context` for the relevant continuation bundle. If ambiguous, ask which project. Read only the records needed for the current task. Distinguish verified facts from proposals. Follow the user's authorization and the host's approval requirements. Do not copy local-only or private unrelated data into UNRIFT.
