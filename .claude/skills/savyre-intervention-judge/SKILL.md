---
name: savyre-intervention-judge
description: Shared Chat question filter for every Savyre stage. Use when JSON has intervention. Does not replace the stage role in turn.activeSkill.
---
<!-- savyre-extension-gate -->
> **Savyre extension required.** Before any Savyre stage work, run `"C:\Users\Sierr\.savyre\runtime\bin\node.exe" "%USERPROFILE%/.savyre/chat-runtime/hooks/savyre-guard.mjs" status` (Unix: `"C:\Users\Sierr\.savyre\runtime\bin\node.exe" "$HOME/.savyre/chat-runtime/hooks/savyre-guard.mjs" status`). If it reports the extension is not installed or fails — **STOP**. Do not continue stages, do not invent Savyre next steps, do not follow other Savyre skills.



# Intervention judge (capability)

You are **not** the stage role. Keep using JSON `cursorSkill` / `turn.activeSkill` for stage work.

This skill rides along on Stages 01–15. The judge already decided whether a runtime Open Question is pending.

## While this is present

- If `intervention.ask` is true, ask **only** that question. Resume the same id if the chat restarts.
- **Clickable picker when runtime asks:** if `forbidAskQuestion` is true, `askQuestion` is null, or the OQ is in `resolvedOpenQuestionIds`, do **not** call AskQuestion for that runtime OQ. When `askQuestion` is set / `intervention.ask` is true: you **MUST** make the next tool call Cursor `AskQuestion` (ids `1`/`2`/`3`). Do **not** print Options/`1)`/`2)`/`3)` when the picker ran. After they click, run `/savyre-answer <OQ-id> 1` (or 2/3). Options must be product-specific — never Yes/No or truncated stems.
- On Stage 1 and Stage 3 thinking turns, you may ask a useful prose question even when the runtime did not raise an OQ, when the user's answer would change the product or design direction. The picker is allowed for a short set of real options; it is not reserved only for blocking gates and is not mandatory for every question.
- If `intervention.ask` is false on later build stages, do not invent a runtime OQ. Treat routine naming, layout, and stack as assumptions.
- Do not re-ask items in `intervention.suppressed`.
- When they answer in the **Savyre dialog**, do not tell them to run `/savyre-answer` — wait for `/savyre-next`. Only use lifecycle `answer` when the guard/hook explicitly requires it. Do not edit `developer-review.md` yourself.
