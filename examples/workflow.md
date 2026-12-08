---
title: Review handoff
owner: Platform
status: Ready for review
---

# Review handoff

Trace a change from request to review. Select **exact wording** to cite it.

<USER_REQUEST> Keep the review read-only. </USER_REQUEST>

```mermaid
flowchart LR
    A[Request 请求] --> B[Review 审阅]
    B --> C[Ready 就绪]
```

```mermaid
sequenceDiagram
    participant D as Developer
    participant R as Reviewer
    D->>R: Share the plan 发送计划
    R-->>D: Ready for review 可以审阅
```

```mermaid
stateDiagram-v2
    direction LR
    [*] --> Draft
    Draft --> Review: hand off
    Review --> Ready: approve
    Ready --> [*]
```

```mermaid
pie title Review checklist
    "Reviewed" : 3
    "Open" : 1
```
