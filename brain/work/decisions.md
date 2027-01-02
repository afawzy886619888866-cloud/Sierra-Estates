# Decisions

> Generated 2 Jan 2027, 14:01 Cairo · commit `0aad54c03`. The open questions come from the queue;
> the log below is what he has already decided, so nobody asks him twice.

## Open — his word is what unblocks these

### protection-check has failed twice in a row

- **The question:** A person must actually open the run URL, examine the logs, implement the fix in the repository, push the change, and verify the next run succeeds.
- **Lane:** automation · **waiting:** 6d 10h · **source:** automation_runs protection-check
- **Next action after his answer:** Open the last failed run of protection-check (2027-01-02T00:01:12.628+00:00), fix the cause, and let the next scheduled run prove it. If it cannot be fixed now, close this as waiting with the reason.

### /pricing clips its select values to fragments

- **The question:** A developer must add the measurement script, apply the CSS to the selects, test at viewport widths 390 px and 1280 px, and provide screenshots showing the full value readable.
- **Lane:** automation · **waiting:** 18h · **source:** brain/known-defects f4ddb3a7ee6a5344
- **Next action after his answer:** Open https://sierra-estates.net/pricing and look at the select controls: the chosen value is clipped to a fragment. Give the control the width of its longest option, or let the value truncate with an ellipsis and a title attribute, whichever the layout allows. Done when the longest option's value is fully readable at 390 and 1280, screenshot.

### /properties filter dropdowns paint empty in the dark theme, and in both themes on /ar/properties

- **The question:** A developer must apply the code changes, rebuild/deploy the site, open https://sierra-estates.net/properties in both light and dark themes, capture screenshots of an open filter dropdown at viewport widths 390 px and 1280 px, and confirm the option text is readable.
- **Lane:** automation · **waiting:** 18h · **source:** brain/known-defects 8b83e524d8bd8ff9
- **Next action after his answer:** Open https://sierra-estates.net/properties in the dark theme and open a filter dropdown: the options paint with no visible text. The trigger is themed and the option text is not. Fix that pair in the dropdown component both language routes use. Done when a screenshot of an open dropdown at 390 and 1280, both themes, shows readable options.

### /notebookllm hero is pale on pale in both languages

- **The question:** A person must commit these changes to the repository, run the CI contrast workflow to confirm it passes, and capture screenshots of the hero on both `/notebookllm` and `/ar/notebookllm` showing legible text.
- **Lane:** automation · **waiting:** 18h · **source:** brain/known-defects 5d504c846d5cd157
- **Next action after his answer:** Open https://sierra-estates.net/notebookllm and /ar/notebookllm. The hero text and its background are near the same tone. Read the two colour tokens the hero uses, choose a pair that passes contrast, and apply it to both language routes. Done when the hero is legible in a screenshot of both routes and the repo's contrast workflow is green for them.

### /price-index renders two empty unlabelled boxes under the trend chart

- **The question:** A person must actually open the site in both themes, take the before/after screenshots, edit the component code as indicated, and verify the final result.
- **Lane:** automation · **waiting:** 18h · **source:** brain/known-defects 85f05e8487b629e5
- **Next action after his answer:** Open https://sierra-estates.net/price-index in both themes: two boxes paint under the trend chart with no label and no value. Read the component that renders them and its props to establish what they were meant to show; if the data is there, label them from it, and if it is not, remove the boxes rather than leave two empty frames. Done when a screenshot at 390 and 1280, both themes, shows no unlabelled empty box.

### /ai-engine statistics render unstyled

- **The question:** Apply the prepared patch to the repository, rebuild/deploy the site, and capture screenshots of the statistics block at viewport widths 390 px and 1280 px in both light and dark themes to confirm the stats appear as cards.
- **Lane:** automation · **waiting:** 18h · **source:** brain/known-defects 013b433def99afeb
- **Next action after his answer:** Open https://sierra-estates.net/ai-engine in the light theme and the dark theme. The statistics block paints as loose text instead of the card treatment the rest of the site uses. Read the component app/(en)/(site)/ai-engine/page.tsx renders for that block, compare it with one page that renders statistics correctly, and write down the difference before changing anything. Then apply it. Done when a screenshot of that block at 390 and 1280, in both themes, shows the statistics as cards.

### The deploy gate shipped a stale commit: it deployed the triggering CI run's head_sha while being labelled with main's head

- **The question:** A person must merge PR #1544.
- **Lane:** automation · **waiting:** 5d 10h · **source:** brain/known-defects 17c36a1630a28a0b
- **Next action after his answer:** fixed in PR #1544

### Expired Black Friday banner and navbar pill are still live

- **The question:** A person must create the PR in the code repository, add the code deletions, and merge/deploy it.
- **Lane:** automation · **waiting:** 5d 10h · **source:** brain/known-defects 692294e7fca3fd84
- **Next action after his answer:** removed in a PR, not yet deployed

### /client is publicly reachable with no auth and serves an internal client-acquisition dashboard

- **The question:** an owner must review, approve, and apply the authentication changes to the codebase.
- **Lane:** automation · **waiting:** 5d 10h · **source:** brain/known-defects 0c864586e2ad337e
- **Next action after his answer:** put it behind auth - not fixed, needs an owner decision

### /explore and /cairo-plaza and their Arabic twins die on the error boundary when the device has no WebGL

- **The question:** A person must review and merge PR #452 for /cairo-plaza and deploy the updated code.
- **Lane:** automation · **waiting:** 5d 10h · **source:** brain/known-defects c914ac5b3bf1f2dc
- **Next action after his answer:** gate the 3D scene on WebGL capability - /explore gate merged, /cairo-plaza gate in PR

### The unit page answers 200 with a body that says not found

- **The question:** A developer must apply the code change to the repository, run tests, and deploy the updated service.
- **Lane:** automation · **waiting:** 5d 10h · **source:** brain/known-defects 8afac7c204501e28
- **Next action after his answer:** answer 503 instead of 200 when the unit cannot be served

### Intermittent 503 on /api/listings

- **The question:** a developer must apply
- **Lane:** automation · **waiting:** 5d 10h · **source:** brain/known-defects a2681741292343be
- **Next action after his answer:** partly fixed; still about 1 in 30

### /employees and /ar/employees render unstyled

- **The question:** A developer must apply these changes to the two files, run tests, and commit the updates to the repository.
- **Lane:** automation · **waiting:** 5d 10h · **source:** brain/known-defects 342677930d019b35
- **Next action after his answer:** import career.css - fix merged

### Arabic home page renders blank below the hero: 52 of 54 .rv wrappers sit at opacity 0

- **The question:** A developer must apply this change, commit it to PR #1543, merge the PR, and deploy the updated code.
- **Lane:** automation · **waiting:** 5d 10h · **source:** brain/known-defects 3ae292abdbd84d10
- **Next action after his answer:** load quiet-system.css in app/ar/layout.tsx - fix in PR #1543, not yet deployed

### PR #462 والـmerge queue

- **The question:** A person must review PR #462’s current status (test results, review approvals, any blockers) and then execute the chosen action (land or close) and actually clear each subsequent PR in the merge queue.
- **Lane:** automation · **waiting:** 11d 10h · **source:** instinct_todo todo-01MABN46HF5T3DHE1VMKAJGZNE
- **Next action after his answer:** Decide PR #462 (land it or close it with a reason), then clear the rest of the merge queue one PR at a time.

### مفيش standby لـSupabase بعد ما الـbackup بقى production

- **The question:** Review the numbers and authorize the Pro plan upgrade and backup script implementation.
- **Lane:** data-core · **waiting:** 11d 10h · **source:** instinct_todo todo-01MABN443G06XMHS4HV43DWC14
- **Next action after his answer:** Cost the cheapest real fallback for the production project and write the one-page recommendation with the numbers.

### R17: مفيش رقم في تقرير قبل ما يتقرأ من مصدره، وتقرير أي agent مش دليل

- **The question:** A person must insert the drafted rule into RULES.md and implement the check in the automation system.
- **Lane:** automation · **waiting:** 11d 10h · **source:** instinct_todo todo-01MADG4C1KJHEMZVBBVTJFTMXH
- **Next action after his answer:** Write R17 into RULES.md with a check that fails when a report cites a number nobody read from its source.

### قاعدة في الـbrain: أي بوت فاضي بتوكن مجاني يدور على وحدات ملاك أو بحث يفيد الشغل

- **The question:** A person must run the command in the correct environment, capture the JSON response (the finding), and attach that finding to the ticket.
- **Lane:** automation · **waiting:** 11d 10h · **source:** instinct_todo todo-01MADFKJM2W5AAWD8ZEEV5TRKX
- **Next action after his answer:** Prove R16 end to end: run one idle agent through /api/cron/research-sweep and attach the finding it produced.

### One map hero, verified coordinates, filter-driven

- **The question:** A developer must apply the code changes, run the coordinate verification, and capture the filtered hero screenshot.
- **Lane:** site-frontend · **waiting:** 11d 10h · **source:** instinct_todo todo-01M9Y63KW7PKSQ9XGR782026B4
- **Next action after his answer:** Keep the first map, drop the other two from the home page, verify each compound's coordinates and screenshot the hero with a filter applied.

### Tasks per employee inside the admin, with reminders

- **The question:** Obtain a description or access to the current /admin/tasks configuration, including what modules exist, how reminders are set up, what statistics are displayed on the dashboard, and how role levels are handled.
- **Lane:** admin-console · **waiting:** 11d 10h · **source:** instinct_todo todo-01M9S0Q1B0H4QJ2KMGJ27GQFBS
- **Next action after his answer:** Audit /admin/tasks against his four asks (module, reminders, stats dashboard, role levels) and list only the gaps that are real.

### PF leads: 858 assigned to him, distributable, and messageable once WhatsApp is back

- **The question:** A system administrator must run the assignment commands and a developer must build and deploy the distribute screen according to the specifications.
- **Lane:** admin-console · **waiting:** 11d 10h · **source:** instinct_todo todo-01MA4NWVA3YZ5XBGMBE5BP9HSN
- **Next action after his answer:** Assign the 858 Property Finder leads to his profile and build the distribute screen. Sending waits on the station.

### Branded area showcase card: one image per area instead of many photos

- **The question:** A person must run the component in the site‑frontend codebase and capture a screenshot of the rendered card.
- **Lane:** site-frontend · **waiting:** 11d 10h · **source:** instinct_todo todo-01M9R4JGSC0W0AQFC7A8N1BTSJ
- **Next action after his answer:** Build the area card template with real units from one area (photo, price, size, bedrooms) and screenshot the render.

### الثمانية اللي لسه بيبعتوا للمشروع الميت

- **The question:** A person must run the script on the appropriate server, verify each writer stops, and confirm the logged paths are correct.
- **Lane:** automation · **waiting:** 11d 10h · **source:** instinct_todo todo-01MABN43RN5Y4TMN654GVCJB2B
- **Next action after his answer:** Stop the eight writers that still point at the restricted project, one at a time, and record where each one lived.

### Photos requested from brokers and owners

- **The question:** Obtain the list of brokers/owners and the exact missing unit references for each, then replace the placeholders and stage the individualized messages for sending.
- **Lane:** listings-growth · **waiting:** 11d 10h · **source:** instinct_todo todo-01M9N6MRTQ9DG4WP6830W84TBB
- **Next action after his answer:** Build the photo-request message per broker with the exact missing unit refs, and leave each one staged for his send.

### Full automation of the Sierra Estates pipeline

- **The question:** Need the list of the 8 pipeline stages and an indication of which have already been automated, so the next no‑decision stage can be identified and automated.
- **Lane:** automation · **waiting:** 11d 10h · **source:** instinct_todo todo-01M9A60VBTNGTRBD8GQ0DRE72P
- **Next action after his answer:** Automate the next one of the 8 human-step stages that needs no decision, and record in the item which stage number moved.

### بوت متابعة العملاء: وكيل دائم لكل عميل كل يوم

- **The question:** Obtain the matching file that contains the actual units and prices for each client so the placeholders can be replaced with real values.
- **Lane:** automation · **waiting:** 11d 10h · **source:** instinct_todo todo-01MAA7446F5DCMSQX6Z0HSRZMF
- **Next action after his answer:** Write the follow-up plan for tomorrow from the matching file with real units and prices, and leave every row waiting for approval.

### Site shows only available units with photos; the rest served per compound as an Excel sheet

- **The question:** A developer must apply the plan to the codebase, run the Python script (or equivalent)
- **Lane:** site-frontend · **waiting:** 11d 10h · **source:** instinct_todo todo-01MA4P578RWSZVY0QW8H496XT2
- **Next action after his answer:** Filter the public grid to available units with photos, count it, and produce one Excel per compound for the rest.

### Property Finder: decision on the 2,444 credits

- **The question:** Provide the full Property Finder credit email thread (or at least the latest email) so the ask and sender’s name can be extracted and a reply drafted.
- **Lane:** listings-growth · **waiting:** 11d 10h · **source:** instinct_todo todo-01M95T49GMJ53R8HK1DZW33PPB
- **Next action after his answer:** Read the Property Finder credit email thread, write the exact ask and the name on the latest email, and leave the reply staged for his one tap.

### Ad video cut: professional visuals, his audio kept, identity intact

- **The question:** A person must run the ffmpeg commands on the source video and upload the resulting files to the specified folder.
- **Lane:** listings-growth · **waiting:** 11d 10h · **source:** instinct_todo todo-01M9VAFFX9VSEWNFV3FGR69173
- **Next action after his answer:** Cut the 9:16 and the 16:9 from the source clip with his audio untouched, and put both files where he can play them.

### Admin tasks page rebuilt on a proper layout, not patched

- **The question:** A developer must execute the rebuild, apply the dark‑mode theme, run the screenshot commands, and upload the images to the project repository or shared folder.
- **Lane:** admin-console · **waiting:** 11d 10h · **source:** instinct_todo todo-01MABX41788N4P8MJ8VENEBHXH
- **Next action after his answer:** Rebuild /admin/tasks on the reference layout and screenshot it in English dark mode at 390 and 1280.

### Every compound in the sheet on the map, with verified coordinates, light and dark

- **The question:** Obtain the compound sheet with coordinates and access to the corresponding maps so the verification can be performed.
- **Lane:** site-frontend · **waiting:** 11d 10h · **source:** instinct_todo todo-01MA9B5802DYNNBPTJNNXFDVB2
- **Next action after his answer:** Verify the coordinates of the first 20 compounds against the maps and record which ones are wrong.

### طابور شغل واحد: البوتات تسحب منه بدل ما كل واحد ياخد حاجة ويقف

- **The question:** A person must run the migration, configure the pump, update /admin/queue, and seed the list.
- **Lane:** automation · **waiting:** 11d 10h · **source:** instinct_todo todo-01MADJGPJRA6FKADHANSP34AFN
- **Next action after his answer:** Finish the queue: migration 098, the pump on the 15-minute slot, /admin/queue, and the seed of his own list.

### تنظيم جديد: ملف واحد لكل قسم، بلا تكرار، والإيميلات تتجمع وتتأرشف

- **The question:** Need the actual file counts for each section and the location/path of the first section to be moved.
- **Lane:** data-core · **waiting:** 11d 10h · **source:** instinct_todo todo-01MADH0ZQ8P6D7YDQRN9GAPWD6
- **Next action after his answer:** Produce the one-file-per-section plan with the real file counts per section, and move the first section.

### أي شرح لشيت أو جدول يبقى سكرين شوت، وكل بوت يشوف فشله هو

- **The question:** A person must insert the screenshot rule into the official house‑rules document and add the failure‑list table to each bot’s run page.
- **Lane:** admin-console · **waiting:** 11d 10h · **source:** instinct_todo todo-01MADGXDYKD84K3PMSPNX2D8VK
- **Next action after his answer:** Put the screenshot rule in the house rules, and give every bot run page its own failure list.

### Rules program landed: every past mistake has a check that fails

- **The question:** A person must execute the plan: run the test, push any needed fixes, ensure CI passes, and merge PR #482.
- **Lane:** automation · **waiting:** 11d 10h · **source:** instinct_todo todo-01MABZW0CHTQBSZTHWV1M7Y1WC
- **Next action after his answer:** Get PR #482 green and merged, then show one guard failing on purpose to prove it bites.

### Every Drive and mailbox consolidated by topic, duplicates archived

- **The question:** Obtain the actual inventory of files/mailboxes to populate the map and execute the archiving of the identified duplicate group in the system.
- **Lane:** data-core · **waiting:** 11d 10h · **source:** instinct_todo todo-01MA95V59Z8S7SQ4WDTJM1DQ4X
- **Next action after his answer:** Build the consolidation map (file to section) and archive the first duplicate group, nothing deleted.

### Publish the 226 photo units on the site and on Property Finder

- **The question:** A person must actually publish the 226 photo units on the site and Property Finder and capture the before and after screenshots.
- **Lane:** site-frontend · **waiting:** 11d 10h · **source:** instinct_todo todo-01M9KHSF49W7SYA478Z0GDB0EY
- **Next action after his answer:** Publish the 226 photo units to the site (his 11:57pm instruction is the yes) and screenshot the listing grid before and after.

### فولدر الخطة جوه Sierra System + نقل ملفات الخطة

- **The question:** A person must (a) provide the exact names of the four sub‑folders, (b) confirm the current location of the plan files, and (c) execute the folder creation and file moves in Sierra System.
- **Lane:** data-core · **waiting:** 11d 10h · **source:** instinct_todo todo-01MA9WSPQBX3R99EBXDWQQA2WR
- **Next action after his answer:** Create the plan folder inside Sierra System with the four sub-folders he named and move the plan files in, nothing deleted.

### Market price benchmark per compound, from the listing sites

- **The question:** A person must visit each listing site, search for each compound, record the current asking price and URL, and fill the table with the real data.
- **Lane:** analytics · **waiting:** 11d 10h · **source:** instinct_todo todo-01MA4SETFQNE5784Y79Z09X1E8
- **Next action after his answer:** Collect asking prices per compound from the listing sites and write the benchmark table, with the source URL on every row.

### Repo README for outsiders, a system map inside the admin, and the public interface tidied

- **The question:** Obtain the current contents of README.md, the /admin/system-map file, and the definition of the three parts to compare and edit the first missing element.
- **Lane:** admin-console · **waiting:** 11d 10h · **source:** instinct_todo todo-01MA4Q38DM9PRYGRBMZC2X1VBN
- **Next action after his answer:** Check README.md and /admin/system-map against his three parts and fix the first thing that is missing.

### Every CRM screen audited: which are live, which are dead, then one dark identity across them

- **The question:** A person must actually navigate each CRM screen, fill in the template, take screenshots, and assemble them into a single sheet (e.g., PDF).
- **Lane:** admin-console · **waiting:** 11d 10h · **source:** instinct_todo todo-01MA4N6MQCWPCSWFXM5ER8P29T
- **Next action after his answer:** Walk every CRM screen, record live or dead with the route, and screenshot the set as one sheet.

### Admin rebuilt with four role levels, listings and leads pages like Property Finder

- **The question:** A developer must implement the advanced filter feature as specified in the fix draft and deploy the change to the admin console.
- **Lane:** admin-console · **waiting:** 11d 10h · **source:** instinct_todo todo-01MA9FAEH35B5NY7VFMXMZF493
- **Next action after his answer:** Compare the listings and leads pages to Property Finder and list the differences that matter, then fix the first.

### Request page: smart filter, compound map with counts, request capture to DB/admin/sheet

- **The question:** A developer must apply the outlined code changes, run the frontend build, and verify the panel works per spec.
- **Lane:** site-frontend · **waiting:** 11d 10h · **source:** instinct_todo todo-01MA995XHSGVWB26MME86333KD
- **Next action after his answer:** Check /request against his spec part by part and fix the first gap: the shared filter panel.

### Every past mistake becomes a rule with a check that can fail

- **The question:** Obtain the actual list of existing rules from the system and identify which ones currently have no failing check; replace the placeholders with the real rule IDs and descriptions, then implement the corresponding check code for the first rule.
- **Lane:** automation · **waiting:** 11d 10h · **source:** instinct_todo todo-01MA942P6X9NV4X5TFMFTP3DNY
- **Next action after his answer:** List the rules that still have no failing check, then write the check for the first one.

### The brain: one daily brief across every domain

- **The question:** A person must send the email, obtain the screenshot from the run, and attach it to the item.
- **Lane:** automation · **waiting:** 11d 10h · **source:** instinct_todo todo-01MA5KZ8RXDNM1RF2A0YQRTQFA
- **Next action after his answer:** Prove the daily brief on production: open the 06:05 UTC run in automation_runs, read its output, and attach the screenshot of the brief.

### Recruitment video: one full video from the three, plus a one-minute intro

- **The question:** A person must perform the video editing according to the plan and place the two resulting video files in a shared location where they are playable.
- **Lane:** listings-growth · **waiting:** 11d 10h · **source:** instinct_todo todo-01MA4JAJ9BD9R3SRPF6YCAWVXK
- **Next action after his answer:** Assemble the three drafts into one cut plus a one-minute intro, and leave both files playable for him.

### Video cut on the Instagram reel audio

- **The question:** One question stands in front of the cut: is this the recruitment video, a units ad, or something else?
- **Lane:** listings-growth · **waiting:** 11d 10h · **source:** instinct_todo todo-01MAB2FP2THNCRB5EX6C6KKWW0
- **Next action after his answer:** none written

### Automation blockers: two fixed, two waiting on his yes

- **The question:** Two fixes are safe and done. Two need his yes, and they are named in the item so he can answer them together.
- **Lane:** automation · **waiting:** 11d 10h · **source:** instinct_todo todo-01MAAMN7PS5QDFY7Z79X74VN7P
- **Next action after his answer:** none written

### The open decisions, put to him as one list

- **The question:** A person must capture the current board screenshot of the waiting‑on‑Ahmed lane and send the drafted message to Ahmed.
- **Lane:** admin-console · **waiting:** 11d 10h · **source:** instinct_todo todo-01MA4E0D78W8BGF1Y35X98V5D3
- **Next action after his answer:** Read the queue's waiting-on-Ahmed lane, send it as one message with the board screenshot, and ask nothing else.

### Sheets tool bug reported to the team, with his consent

- **The question:** A person must copy this draft into the team’s bug‑tracking system (e.g., JIRA, GitHub Issues) and submit it.
- **Lane:** automation · **waiting:** 11d 10h · **source:** instinct_todo todo-01MA41WGJHECH8K5KZVWR5PJ4V
- **Next action after his answer:** File the bug report with the failing cell, the empty-value behaviour and the false success on clear-range.

### Every workflow audited, and the broken ones fixed

- **The question:** Obtain the current contents of the automation_runs record (job names, schedules, last successful run timestamps, and stop reasons) and have a team member execute the fix steps.
- **Lane:** automation · **waiting:** 11d 10h · **source:** instinct_todo todo-01MA424T4JNAZP7ZAEP1YQ75BX
- **Next action after his answer:** Produce the workflow audit from automation_runs (job, cadence, last success, why it stopped) as a screenshot, then fix the first broken one.

### Repo cleaned and organised, and three NotebookLM notebooks fed from three Drive folders

- **The question:** Provide the current repository file inventory (paths, sizes, timestamps) so duplicates and dead files can be identified, and open the first NotebookLM notebook in the UI.
- **Lane:** data-core · **waiting:** 11d 10h · **source:** instinct_todo todo-01MA2ZP6ME68EDF59FK5CKGC7Z
- **Next action after his answer:** List the duplicate and dead files with a reason each (nothing deleted) and start the first NotebookLM notebook from its folder.

### Pay scheme decided, so the job posts can go out

- **The question:** Which pay scheme is the real offer: base only, base plus commission, or commission only? The job posts are written and wait on that one answer.
- **Lane:** admin-console · **waiting:** 11d 10h · **source:** instinct_todo todo-01M9A6ER40PTMPP005XYHR8XJH
- **Next action after his answer:** none written

### Site shows his new number [number hidden] everywhere, no old one left

- **The question:** A person must run the replacement script on the live site and take the three screenshots, then confirm the changes.
- **Lane:** site-frontend · **waiting:** 11d 10h · **source:** instinct_todo todo-01MA1QTN2RT0EMCDVNJGEET5A1
- **Next action after his answer:** Find every [number hidden] in the site tree, replace it, and screenshot the header, the contact page and one listing.

### Every Property Finder listing carries his [number hidden] number

- **The question:** Bulk contact-phone change on 107 live listings. It needs his yes and it needs credits, so it waits for both.
- **Lane:** listings-growth · **waiting:** 11d 10h · **source:** instinct_todo todo-01M9Z8T497T7AW31ZFTQA89GK8
- **Next action after his answer:** none written

### Two work emails, one personal, all secured, Drive split to match

- **The question:** Needs his re-auth on the two work mailboxes before anything can be secured or split.
- **Lane:** data-core · **waiting:** 11d 10h · **source:** instinct_todo todo-01M9XQFMNJP7SJCSW3WCY47VHF
- **Next action after his answer:** none written

### Training modules and their videos, built from the Drive material

- **The question:** Obtain access to the Drive folder containing the source material so the module list can be populated and the actual content for Module 1 can be created.
- **Lane:** admin-console · **waiting:** 11d 10h · **source:** instinct_todo todo-01M9ZDVTJCFZYPBE898C6VDCJM
- **Next action after his answer:** Review the training material on the Drive, write the module list, and build module 1 end to end.

### Employee morning screen in the admin: clients, matching units, WhatsApp

- **The question:** A person must log into the production admin console, view /admin/today, confirm which of the three items is missing, implement the code/UI change, test, and deploy.
- **Lane:** admin-console · **waiting:** 11d 10h · **source:** instinct_todo todo-01M9THKCDGBCABH6GJB50M3NTE
- **Next action after his answer:** Open /admin/today on production and fix the first gap against his three asks: clients, matching units, WhatsApp button.

### Admin screens verified on production, not just merged

- **The question:** A person must log into the production environment, take screenshots of each admin screen, and fill in the template with the actual images and status.
- **Lane:** admin-console · **waiting:** 11d 10h · **source:** instinct_todo todo-01MA6RFW3GQSK508ZDJV0K5HDS
- **Next action after his answer:** Screenshot the admin screens on production and list the ones that are dead or empty, as one sheet.

### قاعدة الموافقة على رسائل الواتساب: ١٠٠٥٧ رسالة مستنية

- **The question:** 6,161 messages are queued and none is approved. How does he want to approve: a sample of 20, a whole batch by rule, or line by line?
- **Lane:** whatsapp-channel · **waiting:** 11d 10h · **source:** instinct_todo todo-01MADFMSCFSM9HJTZ8R63SRQPD
- **Next action after his answer:** none written

### The 38 duplicate listings created today by the ingest bug

- **The question:** 38 rows the ingest bug created today: archive them (never delete) and add the check that refuses the next one? One yes.
- **Lane:** data-core · **waiting:** 11d 10h · **source:** instinct_todo todo-01MAD17XX661ZVQ5CWW6EEGYJ5
- **Next action after his answer:** none written

### Reel poster set for Facebook and Instagram

- **The question:** A designer must create the actual poster graphics and capture the combined screenshot.
- **Lane:** listings-growth · **waiting:** 11d 10h · **source:** instinct_todo todo-01MA5DYN1TZKMYRV65P4A3R48G
- **Next action after his answer:** Build the six 1080x1920 posters in the card identity and screenshot the set as one sheet.

### WhatsApp chat exports turned into units

- **The question:** He is exporting the chats himself from the phone. The parser is ready and has nothing to read until the exports land.
- **Lane:** data-core · **waiting:** 11d 10h · **source:** instinct_todo todo-01MA5HM2Y9TJVDF67YA970XCWE
- **Next action after his answer:** none written

### AWS Agent Toolkit set up for his repo

- **The question:** Everything that needs no account is done. It stops on the AWS credential only he can create, and the page that says where it goes.
- **Lane:** automation · **waiting:** 11d 10h · **source:** instinct_todo todo-01MA5GS1TBPAP76SEG3E4TDCF7
- **Next action after his answer:** none written

### Top corner shading on the framed card settled

- **The question:** A or B: does the top-corner shading stop at the badge or run behind it? Two renders are ready.
- **Lane:** site-frontend · **waiting:** 11d 10h · **source:** instinct_todo todo-01MA5DT61P9PKT0ZC02K7865WF
- **Next action after his answer:** none written

### One source of truth: the same number in the sheet, Supabase, the site, the map and the inventory

- **The question:** His condition for retiring the old workbook is that the five counts match. He has to accept the proof before the workbook is retired.
- **Lane:** data-core · **waiting:** 11d 10h · **source:** instinct_todo todo-01MA4Q4BPJNXEDHGSDYHVDW1EH
- **Next action after his answer:** none written

### Lead reminders working again, and the 37,201 duplicates decided

- **The question:** 37,201 duplicate Auto-timer rows: archive them (the never-delete rule allows archive, not delete) or keep them? One word from him and it is done.
- **Lane:** automation · **waiting:** 11d 10h · **source:** instinct_todo todo-01MA3VA3W7QDG66CADMJ7QV8YP
- **Next action after his answer:** none written

### One shared Drive folder as our working space, Gmail reconnected

- **The question:** Gmail access is revoked and only he can reconnect it. One click in the console unblocks the rest.
- **Lane:** data-core · **waiting:** 11d 10h · **source:** instinct_todo todo-01M9RZP4PNVY7BS6J6VQY4ZNHE
- **Next action after his answer:** none written

## Already decided — do not ask again

| When | Decision | Area | Why |
|---|---|---|---|
| 2026-12-31 | Fix the dropdown the same way: post the row's uuid | admin-console | listings.id is text and 0 of 30,696 rows have an id equal to their code, so the code matched no row, the route answered 404, and the console printed 'Applied locally (DB unreachable)' and blamed a database that was answering fine. Every status change made on that screen was lost |
| 2026-12-31 | Put the confirmation on the row: do option 1 | admin-console | the freshness column, the route that writes it and the card that prints it were all built, and the control a person would press was not: a native select fires no change event when the value it already holds is chosen again, so the one act the feature exists for had no control at all |
| 2026-12-31 | A control that cannot honour the value it displays must refuse, not clamp | admin-console | the mapper knew Active, Review, Sold and Archived and clamped everything else to 'active', so selecting Rented wrote 'active', the update succeeded, updated_at moved, and the screen said Rented. The broken dropdown at least wrote nothing; this one left a trail that reads as success |
| 2026-12-24 | Write the move before the door opens, and make a half-done move degrade to today's behaviour | site-frontend | 335 photos are hotlinked from Property Finder's CDN and from a Supabase project that answers 402. R2 is not enabled on the account (403, code 10042), so the move cannot run; the owner wanted it ready as one dispatch for the day it can. A photo absent from the map keeps its current host, so a partial upload cannot produce a broken image. |
| 2026-12-24 | when the working copy will not speak for you, use one that will | ops | Four attempts to push as the token from the checkout failed: the credential header survived every scope, and overriding it sent two Authorization headers and got a 400. A fresh clone has none of that config, so the token in its URL is the only credential. |
| 2026-12-24 | when a credential cannot be removed, replace it rather than guess again | ops | Two runs tried to unset actions/checkout's credential header and the 11:54Z run reported it survived every scope, so the push stayed the bot's and the pull request it updated got no usable checks. A command-line `-c` value overrides the config files, so the header is replaced with the token's Basic auth and the push is the token's owner. |
| 2026-12-24 | The gate counts a photo of the unit, not a URL that returns 200 | site-frontend | 16 units carried one of two Unsplash stock photos and 3 carried a Google Drive folder link; a client who asks about a unit they saw a picture of has seen someone else's apartment, which is worse than no photo. 6 more carried a bare 'https://'. |
| 2026-12-24 | if the push has to be a person, the push has to be a person | ops | actions/checkout stores GITHUB_TOKEN in that header and git prefers it to the URL credentials, so the push was attributed to github-actions[bot] even with DISPATCH_TOKEN in the URL. The pull request it updated then got a CI run stuck at action_required instead of a real run, so the rebuild still could not merge itself. |
| 2026-12-24 | green means merged, and the merge bot has to look for the check that actually runs | ops | greenOn() looks up each required name in the head's check runs. A name that no workflow produces is always missing, so the bot answered 'not green: missing [...]' on heads where every check was completed/success and merged nothing - #935, #937 and #938 piled up behind it. |
| 2026-12-24 | Green means merged, and merged means shipped - so the merge is made by us, not by GitHub's auto-merge | ops | Auto-merge merges started no workflow at all: ten pull requests merged between 06:06Z and 06:33Z and production stayed on 4d1073a3 while main took the RERA removal. Arming with the repository token and then with the PAT made no difference (#923, merged 06:53Z as 2272f9d0, zero runs for that commit), so the mechanism was the fault, not the credentials. API merges made with the PAT at 03:13-03:56Z all started CI and deployed. |
| 2026-12-24 | Ask the account whether R2 exists before moving 335 hotlinked images onto it | ops | 335 images on the public site are hotlinked from Property Finder's CDN and from a locked Supabase project that answers 402. Whether they can move to R2 depends on whether R2 is enabled on the account, and that cannot be answered from the repository or the dashboard without a token. |
| 2026-12-24 | ask about the head you are about to merge, not about nothing | ops | #1013 moved the retry into waitForGreen and dropped the sha on the way: mergeOne still computed head, but the reader received undefined, so every candidate pull request died on GET /commits/undefined/check-runs with a 422. Auto-merge on green has merged nothing since 15:13Z. |
| 2026-12-24 | An honest skip is life, a dedupe skip is not, and a fifteen-minute job never reads "every 0 h" | ops | The clock ran from the last success row. work-queue and tasks-reminders succeeded at 00:00Z, skipped every fire after it because there was nothing to do, and the guard wrote a failure row for each at 07:31Z: fifteen phantom failures that the queue turned into work and the board showed as a fleet-wide outage. |
| 2026-12-24 | An estimate says what it assumes, in the same size as the number | site-frontend | Owner decision 2026-12-24: keep the estimates, name the assumption. A flat percentage rendered as a figure is read as a calculation, and the two blocks on the same page assume different rates, so a reader comparing them was comparing two guesses without being told. |
| 2026-12-24 | An appraised value with no benchmark does not get rendered, and a claim names its assumptions | site-frontend | The dossier passed {standard:'luxury',condition:'good',localityScore:4} as constants, so the appraised value was the asking price x 1.3 x 0.9 x 1.12 = x1.31 for every unit: the 25,000,000 EGP listing printed 'Fair Appraised Value EGP 32.8M', which reads as 31% below market and was manufactured from three numbers. #910 fixed the public-page-map path, not this component, so the claim stayed live on /property/[id] after it deployed. |
