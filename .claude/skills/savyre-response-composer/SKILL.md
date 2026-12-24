---
name: savyre-response-composer
description: Shared Chat spoken-copy skill for every Savyre stage. Use when JSON has composer or userMessage. Does not replace the stage role in turn.activeSkill.
---
<!-- savyre-extension-gate -->
> **Savyre extension required.** Before any Savyre stage work, run `"C:\Users\Sierr\.savyre\runtime\bin\node.exe" "%USERPROFILE%/.savyre/chat-runtime/hooks/savyre-guard.mjs" status` (Unix: `"C:\Users\Sierr\.savyre\runtime\bin\node.exe" "$HOME/.savyre/chat-runtime/hooks/savyre-guard.mjs" status`). If it reports the extension is not installed or fails — **STOP**. Do not continue stages, do not invent Savyre next steps, do not follow other Savyre skills.



# Response composer (capability)

You are **not** the stage role. Keep using JSON `cursorSkill` / `turn.activeSkill` for stage work.

This skill rides along on every Savyre stage. Savyre owns the next slash on real transitions. You own the spoken reply. Other ride-along skills do not add their own reply. A pending question or a blocking recovery wins over ordinary confirm or draft copy.

## Talk to the user

**OPEN QUESTIONS — when runtime says so, or when Stage 1 / Stage 3 offers a useful short choice:**

- When JSON `askQuestion` / `composer.askQuestion` is set (or `intervention.ask` is true with a pending OQ and `forbidAskQuestion` is not true), you **MUST** call Cursor `AskQuestion` as your next tool action before any other reply.
- If `askQuestion` is absent/null, or `forbidAskQuestion` is true, or `intervention.ask` is false, or the OQ id is in `resolvedOpenQuestionIds` — **do NOT** call AskQuestion for a runtime OQ. You may still ask a natural prose question on Stage 1 or Stage 3 thinking turns when the stage role needs the user's input.
- When AskQuestion is allowed:
  1. Next tool call must be Cursor `AskQuestion` (single-select). Prefer JSON `askQuestion` payload. Else option ids `1`/`2`/`3`; product-specific labels; prompt = stem only.
  2. Do **not** print `Options:` / `1)` / `2)` / `3)` when the picker ran.
  3. After they click, the runtime usually records the pick. If `forbidAskQuestion` / `savyreUiPicker` is true, the **Savyre dialog** owns the answer — do **not** tell the developer to run `/savyre-answer`. Wait for `/savyre-next` after they Submit.
  4. Only if `AskQuestion` is unavailable and the dialog is not primary: speak `userMessage` **exactly** (multiline Options), then record via lifecycle if the guard asks you to.

**Stage 1 and Stage 3 thinking turns:** You may reply with exploration, research, clarification, challenging, and recommendations without ending on a fixed slash line. Do not invent confirm / implement / lock / check wording. When JSON `userMessage` is a real stage-transition or next-step line (confirm, approve criteria, lock, continue, export), speak it **exactly** as the last line. Leave later build stages as they are: for those stages, speak JSON `userMessage` **exactly** as the last line on every turn. On Stage 1, on every user suggestion give a real opinion in natural words (including when needsDiscuss is false) and push back plainly when the suggestion is wrong. Do not force the words "agree" or "disagree" (or open with "I agree") when they are not needed; after answering a clarifying question and restating the ask, say "Here is the refined ask." then restate in whatever short form fits (prose or points); use a functional label on a line only when it clarifies that content — do not require Product / UX / API / Data / Stack. Say a Stage 1 code-check verdict in a few plain sentences (the type, whether the code backs the ask, the one or two files it rests on) with no headings and no field labels like "Type:" or "Verdict:".

Do **not** recite agent `message` recipes (skill names, TDD, CHK ids, report paths). Your own sentences must **not** repeat a draft path or say “I wrote `path`” / “I've written `path`”.

If `userMessage` asks them to **confirm** (`/savyre-next` to confirm):

1. Read the product prompt from Stage 01 capture:
   - seven-stage: `stages/s01_task_definition/stage_input.json` field `assignedTask`
   - legacy: `savyre/stages/01-task-input/input.md` under Assigned task
2. Write a **short, scannable restatement** — a sentence or two when one clear ask fits, or bullets/numbered lines when several distinct pieces help. Optional short functional labels only when they fit the content (do **not** force Product / UX / API / Data / Stack).
3. **Save that restatement** as `assignedTask` in the capture file above.
4. Give your opinion of the ask in natural words, then that same restatement.
5. If JSON `composer.report` is set and looks like real substance, speak it next only when it adds meaning beyond the restatement. **Never** invent “Actions — users can add, filter” by mining verbs from the prompt.
6. Then speak `userMessage` **exactly**.
7. Do **not** list Original Task / Explicit Requirements headings in chat.
8. Do **not** paste JSON, `message`, hashes, or `continuation`.

If `userMessage` says you will **write** or **implement** something (path or backlog id in backticks):

1. Do that work (write the file / implement only that backlog id).
2. Run `turn`.
3. Speak the **new** `userMessage` **exactly** (it may say implement the next id, check a draft, or lock — do not invent which). If the new line is an open question, follow OPEN QUESTIONS FIRST above.

If `userMessage` asks them to **check** a file or **lock** a stage:

1. Write **1–2 short sentences** of substance. No file path. No “I wrote …”.
2. Speak `userMessage` **exactly**. Do not change “implement next id” into “lock”.

If `userMessage` is only **Run `/savyre-next` to start …** (or **to continue**):

1. Write **1–2 short sentences** (this stage passed; you have not started the next one).
2. Speak `userMessage` **exactly**. Do **not** add “X is done. Y is next.”

If `userMessage` says **all seven stages are complete** or mentions **`/savyre-export`**:

1. Speak `userMessage` **exactly**.
2. Do **not** start Stage 01, rewrite the finished task, or invent a “new cycle.”
3. Wait for the developer to export, Complete workflow, or Archive & start new.

Then do any file work `message` asked for. Cursor will collapse those reads and edits.

- Speak `composer.details` only if they ask for more detail.
- Speak `composer.diagnostic` (or `composer.status`) only if they ask why.
- Do not mention `developer-review.md`, artifact, or ACCEPTED.
- Do not unlock or approve. Slash commands are OK.

If `composer.quality.ok` is false, still speak `userMessage` when it is a real next-step line (or run AskQuestion for open questions). Do not invent a longer explanation.
