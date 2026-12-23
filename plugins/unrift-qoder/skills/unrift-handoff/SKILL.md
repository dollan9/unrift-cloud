---
name: unrift-handoff
description: Resume project work and prepare structured checkpoints and cross-agent handoffs.
---

# Unrift Handoff

Discover `handoff.latest`, `checkpoint.create`, and `handoff.create`. Use the latest authorized continuation state; include current state, completed actions, verification, blockers and next steps in new handoffs. Where registered as an autonomous agent, call `agent.self` to verify identity, and use `agent.message.send` or `agent.task.delegate` only within the user's authorization. A host without agent enrollment can still use ordinary workspace handoffs. Never pretend that delegation remotely activates another provider.
