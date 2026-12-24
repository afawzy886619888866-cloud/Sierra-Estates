# Decisions

> Generated 24 Dec 2026, 02:27 Cairo · commit `a0efc9365`. The open questions come from the queue;
> the log below is what he has already decided, so nobody asks him twice.

## Open — his word is what unblocks these

### lead-timers

- **The question:** A developer must apply the batching changes to the automation code, redeploy, manually trigger the lead‑timers dispatch, and confirm the row closes.
- **Lane:** automation · **waiting:** 21h · **source:** automation_runs cron:lead-timers
- **Next action after his answer:** The run died on the Worker's subrequest or CPU ceiling: batch the writes so one invocation stays under 50 subrequests, then force one dispatch of lead-timers and watch this row close

### cline-automation

- **The question:** Obtain the latest error log from the GitHub Actions run for cline‑automation to determine why the workflow didn’t post, then a developer can apply the fix and manually trigger a dispatch.
- **Lane:** automation · **waiting:** 1d 6h · **source:** automation_runs cron:cline-automation
- **Next action after his answer:** Read the last error above and fix cline-automation, then force one dispatch of cline-automation and watch this row close

### stack-health

- **The question:** A person must retrieve the latest error log from the automation_runs system, apply the identified fix to the workflow or reporter, and then manually dispatch the “stack-health” workflow to confirm resolution.
- **Lane:** automation · **waiting:** 1d 6h · **source:** automation_runs cron:stack-health
- **Next action after his answer:** Read the last error above and fix stack-health, then force one dispatch of stack-health and watch this row close

### agent-fleet

- **The question:** Need the last error details from automation_runs for agent-fleet to diagnose and fix.
- **Lane:** automation · **waiting:** 1d 9h · **source:** automation_runs cron:agent-fleet
- **Next action after his answer:** Read the last error above and fix agent-fleet, then force one dispatch of agent-fleet and watch this row close

### ingest-tiers

- **The question:** A person must provide a valid Pollinations.ai API key in the environment or configuration for `ingest-tiers` before this automation run can succeed.
- **Lane:** automation · **waiting:** 1d 10h · **source:** automation_runs cron:ingest-tiers
- **Next action after his answer:** The run died on the Worker's subrequest or CPU ceiling: batch the writes so one invocation stays under 50 subrequests, then force one dispatch of ingest-tiers and watch this row close

### PR #462 والـmerge queue

- **The question:** A person must review PR #462’s current status (test results, review approvals, any blockers) and then execute the chosen action (land or close) and actually clear each subsequent PR in the merge queue.
- **Lane:** automation · **waiting:** 1d 23h · **source:** instinct_todo todo-01MABN46HF5T3DHE1VMKAJGZNE
- **Next action after his answer:** Decide PR #462 (land it or close it with a reason), then clear the rest of the merge queue one PR at a time.

### مفيش standby لـSupabase بعد ما الـbackup بقى production

- **The question:** Review the numbers and authorize the Pro plan upgrade and backup script implementation.
- **Lane:** data-core · **waiting:** 1d 23h · **source:** instinct_todo todo-01MABN443G06XMHS4HV43DWC14
- **Next action after his answer:** Cost the cheapest real fallback for the production project and write the one-page recommendation with the numbers.

### R17: مفيش رقم في تقرير قبل ما يتقرأ من مصدره، وتقرير أي agent مش دليل

- **The question:** A person must insert the drafted rule into RULES.md and implement the check in the automation system.
- **Lane:** automation · **waiting:** 1d 23h · **source:** instinct_todo todo-01MADG4C1KJHEMZVBBVTJFTMXH
- **Next action after his answer:** Write R17 into RULES.md with a check that fails when a report cites a number nobody read from its source.

### قاعدة في الـbrain: أي بوت فاضي بتوكن مجاني يدور على وحدات ملاك أو بحث يفيد الشغل

- **The question:** A person must run the command in the correct environment, capture the JSON response (the finding), and attach that finding to the ticket.
- **Lane:** automation · **waiting:** 1d 23h · **source:** instinct_todo todo-01MADFKJM2W5AAWD8ZEEV5TRKX
- **Next action after his answer:** Prove R16 end to end: run one idle agent through /api/cron/research-sweep and attach the finding it produced.

### One map hero, verified coordinates, filter-driven

- **The question:** A developer must apply the code changes, run the coordinate verification, and capture the filtered hero screenshot.
- **Lane:** site-frontend · **waiting:** 1d 23h · **source:** instinct_todo todo-01M9Y63KW7PKSQ9XGR782026B4
- **Next action after his answer:** Keep the first map, drop the other two from the home page, verify each compound's coordinates and screenshot the hero with a filter applied.

### Tasks per employee inside the admin, with reminders

- **The question:** Obtain a description or access to the current /admin/tasks configuration, including what modules exist, how reminders are set up, what statistics are displayed on the dashboard, and how role levels are handled.
- **Lane:** admin-console · **waiting:** 1d 23h · **source:** instinct_todo todo-01M9S0Q1B0H4QJ2KMGJ27GQFBS
- **Next action after his answer:** Audit /admin/tasks against his four asks (module, reminders, stats dashboard, role levels) and list only the gaps that are real.

### PF leads: 858 assigned to him, distributable, and messageable once WhatsApp is back

- **The question:** A system administrator must run the assignment commands and a developer must build and deploy the distribute screen according to the specifications.
- **Lane:** admin-console · **waiting:** 1d 23h · **source:** instinct_todo todo-01MA4NWVA3YZ5XBGMBE5BP9HSN
- **Next action after his answer:** Assign the 858 Property Finder leads to his profile and build the distribute screen. Sending waits on the station.

### Branded area showcase card: one image per area instead of many photos

- **The question:** A person must run the component in the site‑frontend codebase and capture a screenshot of the rendered card.
- **Lane:** site-frontend · **waiting:** 1d 23h · **source:** instinct_todo todo-01M9R4JGSC0W0AQFC7A8N1BTSJ
- **Next action after his answer:** Build the area card template with real units from one area (photo, price, size, bedrooms) and screenshot the render.

### الثمانية اللي لسه بيبعتوا للمشروع الميت

- **The question:** A person must run the script on the appropriate server, verify each writer stops, and confirm the logged paths are correct.
- **Lane:** automation · **waiting:** 1d 23h · **source:** instinct_todo todo-01MABN43RN5Y4TMN654GVCJB2B
- **Next action after his answer:** Stop the eight writers that still point at the restricted project, one at a time, and record where each one lived.

### Photos requested from brokers and owners

- **The question:** Obtain the list of brokers/owners and the exact missing unit references for each, then replace the placeholders and stage the individualized messages for sending.
- **Lane:** listings-growth · **waiting:** 1d 23h · **source:** instinct_todo todo-01M9N6MRTQ9DG4WP6830W84TBB
- **Next action after his answer:** Build the photo-request message per broker with the exact missing unit refs, and leave each one staged for his send.

### Full automation of the Sierra Estates pipeline

- **The question:** Need the list of the 8 pipeline stages and an indication of which have already been automated, so the next no‑decision stage can be identified and automated.
- **Lane:** automation · **waiting:** 1d 23h · **source:** instinct_todo todo-01M9A60VBTNGTRBD8GQ0DRE72P
- **Next action after his answer:** Automate the next one of the 8 human-step stages that needs no decision, and record in the item which stage number moved.

### بوت متابعة العملاء: وكيل دائم لكل عميل كل يوم

- **The question:** Obtain the matching file that contains the actual units and prices for each client so the placeholders can be replaced with real values.
- **Lane:** automation · **waiting:** 1d 23h · **source:** instinct_todo todo-01MAA7446F5DCMSQX6Z0HSRZMF
- **Next action after his answer:** Write the follow-up plan for tomorrow from the matching file with real units and prices, and leave every row waiting for approval.

### Site shows only available units with photos; the rest served per compound as an Excel sheet

- **The question:** A developer must apply the plan to the codebase, run the Python script (or equivalent)
- **Lane:** site-frontend · **waiting:** 1d 23h · **source:** instinct_todo todo-01MA4P578RWSZVY0QW8H496XT2
- **Next action after his answer:** Filter the public grid to available units with photos, count it, and produce one Excel per compound for the rest.

### Property Finder: decision on the 2,444 credits

- **The question:** Provide the full Property Finder credit email thread (or at least the latest email) so the ask and sender’s name can be extracted and a reply drafted.
- **Lane:** listings-growth · **waiting:** 1d 23h · **source:** instinct_todo todo-01M95T49GMJ53R8HK1DZW33PPB
- **Next action after his answer:** Read the Property Finder credit email thread, write the exact ask and the name on the latest email, and leave the reply staged for his one tap.

### Ad video cut: professional visuals, his audio kept, identity intact

- **The question:** A person must run the ffmpeg commands on the source video and upload the resulting files to the specified folder.
- **Lane:** listings-growth · **waiting:** 1d 23h · **source:** instinct_todo todo-01M9VAFFX9VSEWNFV3FGR69173
- **Next action after his answer:** Cut the 9:16 and the 16:9 from the source clip with his audio untouched, and put both files where he can play them.

### Admin tasks page rebuilt on a proper layout, not patched

- **The question:** A developer must execute the rebuild, apply the dark‑mode theme, run the screenshot commands, and upload the images to the project repository or shared folder.
- **Lane:** admin-console · **waiting:** 1d 23h · **source:** instinct_todo todo-01MABX41788N4P8MJ8VENEBHXH
- **Next action after his answer:** Rebuild /admin/tasks on the reference layout and screenshot it in English dark mode at 390 and 1280.

### Every compound in the sheet on the map, with verified coordinates, light and dark

- **The question:** Obtain the compound sheet with coordinates and access to the corresponding maps so the verification can be performed.
- **Lane:** site-frontend · **waiting:** 1d 23h · **source:** instinct_todo todo-01MA9B5802DYNNBPTJNNXFDVB2
- **Next action after his answer:** Verify the coordinates of the first 20 compounds against the maps and record which ones are wrong.

### طابور شغل واحد: البوتات تسحب منه بدل ما كل واحد ياخد حاجة ويقف

- **The question:** A person must run the migration, configure the pump, update /admin/queue, and seed the list.
- **Lane:** automation · **waiting:** 1d 23h · **source:** instinct_todo todo-01MADJGPJRA6FKADHANSP34AFN
- **Next action after his answer:** Finish the queue: migration 098, the pump on the 15-minute slot, /admin/queue, and the seed of his own list.

### تنظيم جديد: ملف واحد لكل قسم، بلا تكرار، والإيميلات تتجمع وتتأرشف

- **The question:** Need the actual file counts for each section and the location/path of the first section to be moved.
- **Lane:** data-core · **waiting:** 1d 23h · **source:** instinct_todo todo-01MADH0ZQ8P6D7YDQRN9GAPWD6
- **Next action after his answer:** Produce the one-file-per-section plan with the real file counts per section, and move the first section.

### أي شرح لشيت أو جدول يبقى سكرين شوت، وكل بوت يشوف فشله هو

- **The question:** A person must insert the screenshot rule into the official house‑rules document and add the failure‑list table to each bot’s run page.
- **Lane:** admin-console · **waiting:** 1d 23h · **source:** instinct_todo todo-01MADGXDYKD84K3PMSPNX2D8VK
- **Next action after his answer:** Put the screenshot rule in the house rules, and give every bot run page its own failure list.

### Rules program landed: every past mistake has a check that fails

- **The question:** A person must execute the plan: run the test, push any needed fixes, ensure CI passes, and merge PR #482.
- **Lane:** automation · **waiting:** 1d 23h · **source:** instinct_todo todo-01MABZW0CHTQBSZTHWV1M7Y1WC
- **Next action after his answer:** Get PR #482 green and merged, then show one guard failing on purpose to prove it bites.

### Every Drive and mailbox consolidated by topic, duplicates archived

- **The question:** Obtain the actual inventory of files/mailboxes to populate the map and execute the archiving of the identified duplicate group in the system.
- **Lane:** data-core · **waiting:** 1d 23h · **source:** instinct_todo todo-01MA95V59Z8S7SQ4WDTJM1DQ4X
- **Next action after his answer:** Build the consolidation map (file to section) and archive the first duplicate group, nothing deleted.

### Publish the 226 photo units on the site and on Property Finder

- **The question:** A person must actually publish the 226 photo units on the site and Property Finder and capture the before and after screenshots.
- **Lane:** site-frontend · **waiting:** 1d 23h · **source:** instinct_todo todo-01M9KHSF49W7SYA478Z0GDB0EY
- **Next action after his answer:** Publish the 226 photo units to the site (his 11:57pm instruction is the yes) and screenshot the listing grid before and after.

### فولدر الخطة جوه Sierra System + نقل ملفات الخطة

- **The question:** A person must (a) provide the exact names of the four sub‑folders, (b) confirm the current location of the plan files, and (c) execute the folder creation and file moves in Sierra System.
- **Lane:** data-core · **waiting:** 1d 23h · **source:** instinct_todo todo-01MA9WSPQBX3R99EBXDWQQA2WR
- **Next action after his answer:** Create the plan folder inside Sierra System with the four sub-folders he named and move the plan files in, nothing deleted.

### Market price benchmark per compound, from the listing sites

- **The question:** A person must visit each listing site, search for each compound, record the current asking price and URL, and fill the table with the real data.
- **Lane:** analytics · **waiting:** 1d 23h · **source:** instinct_todo todo-01MA4SETFQNE5784Y79Z09X1E8
- **Next action after his answer:** Collect asking prices per compound from the listing sites and write the benchmark table, with the source URL on every row.

### Repo README for outsiders, a system map inside the admin, and the public interface tidied

- **The question:** Obtain the current contents of README.md, the /admin/system-map file, and the definition of the three parts to compare and edit the first missing element.
- **Lane:** admin-console · **waiting:** 1d 23h · **source:** instinct_todo todo-01MA4Q38DM9PRYGRBMZC2X1VBN
- **Next action after his answer:** Check README.md and /admin/system-map against his three parts and fix the first thing that is missing.

### Every CRM screen audited: which are live, which are dead, then one dark identity across them

- **The question:** A person must actually navigate each CRM screen, fill in the template, take screenshots, and assemble them into a single sheet (e.g., PDF).
- **Lane:** admin-console · **waiting:** 1d 23h · **source:** instinct_todo todo-01MA4N6MQCWPCSWFXM5ER8P29T
- **Next action after his answer:** Walk every CRM screen, record live or dead with the route, and screenshot the set as one sheet.

### Admin rebuilt with four role levels, listings and leads pages like Property Finder

- **The question:** A developer must implement the advanced filter feature as specified in the fix draft and deploy the change to the admin console.
- **Lane:** admin-console · **waiting:** 1d 23h · **source:** instinct_todo todo-01MA9FAEH35B5NY7VFMXMZF493
- **Next action after his answer:** Compare the listings and leads pages to Property Finder and list the differences that matter, then fix the first.

### Request page: smart filter, compound map with counts, request capture to DB/admin/sheet

- **The question:** A developer must apply the outlined code changes, run the frontend build, and verify the panel works per spec.
- **Lane:** site-frontend · **waiting:** 1d 23h · **source:** instinct_todo todo-01MA995XHSGVWB26MME86333KD
- **Next action after his answer:** Check /request against his spec part by part and fix the first gap: the shared filter panel.

### Every past mistake becomes a rule with a check that can fail

- **The question:** Obtain the actual list of existing rules from the system and identify which ones currently have no failing check; replace the placeholders with the real rule IDs and descriptions, then implement the corresponding check code for the first rule.
- **Lane:** automation · **waiting:** 1d 23h · **source:** instinct_todo todo-01MA942P6X9NV4X5TFMFTP3DNY
- **Next action after his answer:** List the rules that still have no failing check, then write the check for the first one.

### The brain: one daily brief across every domain

- **The question:** A person must send the email, obtain the screenshot from the run, and attach it to the item.
- **Lane:** automation · **waiting:** 1d 23h · **source:** instinct_todo todo-01MA5KZ8RXDNM1RF2A0YQRTQFA
- **Next action after his answer:** Prove the daily brief on production: open the 06:05 UTC run in automation_runs, read its output, and attach the screenshot of the brief.

### Recruitment video: one full video from the three, plus a one-minute intro

- **The question:** A person must perform the video editing according to the plan and place the two resulting video files in a shared location where they are playable.
- **Lane:** listings-growth · **waiting:** 1d 23h · **source:** instinct_todo todo-01MA4JAJ9BD9R3SRPF6YCAWVXK
- **Next action after his answer:** Assemble the three drafts into one cut plus a one-minute intro, and leave both files playable for him.

### Video cut on the Instagram reel audio

- **The question:** One question stands in front of the cut: is this the recruitment video, a units ad, or something else?
- **Lane:** listings-growth · **waiting:** 1d 23h · **source:** instinct_todo todo-01MAB2FP2THNCRB5EX6C6KKWW0
- **Next action after his answer:** none written

### Automation blockers: two fixed, two waiting on his yes

- **The question:** Two fixes are safe and done. Two need his yes, and they are named in the item so he can answer them together.
- **Lane:** automation · **waiting:** 1d 23h · **source:** instinct_todo todo-01MAAMN7PS5QDFY7Z79X74VN7P
- **Next action after his answer:** none written

### The open decisions, put to him as one list

- **The question:** A person must capture the current board screenshot of the waiting‑on‑Ahmed lane and send the drafted message to Ahmed.
- **Lane:** admin-console · **waiting:** 1d 23h · **source:** instinct_todo todo-01MA4E0D78W8BGF1Y35X98V5D3
- **Next action after his answer:** Read the queue's waiting-on-Ahmed lane, send it as one message with the board screenshot, and ask nothing else.

### Sheets tool bug reported to the team, with his consent

- **The question:** A person must copy this draft into the team’s bug‑tracking system (e.g., JIRA, GitHub Issues) and submit it.
- **Lane:** automation · **waiting:** 1d 23h · **source:** instinct_todo todo-01MA41WGJHECH8K5KZVWR5PJ4V
- **Next action after his answer:** File the bug report with the failing cell, the empty-value behaviour and the false success on clear-range.

### Every workflow audited, and the broken ones fixed

- **The question:** Obtain the current contents of the automation_runs record (job names, schedules, last successful run timestamps, and stop reasons) and have a team member execute the fix steps.
- **Lane:** automation · **waiting:** 1d 23h · **source:** instinct_todo todo-01MA424T4JNAZP7ZAEP1YQ75BX
- **Next action after his answer:** Produce the workflow audit from automation_runs (job, cadence, last success, why it stopped) as a screenshot, then fix the first broken one.

### Repo cleaned and organised, and three NotebookLM notebooks fed from three Drive folders

- **The question:** Provide the current repository file inventory (paths, sizes, timestamps) so duplicates and dead files can be identified, and open the first NotebookLM notebook in the UI.
- **Lane:** data-core · **waiting:** 1d 23h · **source:** instinct_todo todo-01MA2ZP6ME68EDF59FK5CKGC7Z
- **Next action after his answer:** List the duplicate and dead files with a reason each (nothing deleted) and start the first NotebookLM notebook from its folder.

### Pay scheme decided, so the job posts can go out

- **The question:** Which pay scheme is the real offer: base only, base plus commission, or commission only? The job posts are written and wait on that one answer.
- **Lane:** admin-console · **waiting:** 1d 23h · **source:** instinct_todo todo-01M9A6ER40PTMPP005XYHR8XJH
- **Next action after his answer:** none written

### Site shows his new number [number hidden] everywhere, no old one left

- **The question:** A person must run the replacement script on the live site and take the three screenshots, then confirm the changes.
- **Lane:** site-frontend · **waiting:** 1d 23h · **source:** instinct_todo todo-01MA1QTN2RT0EMCDVNJGEET5A1
- **Next action after his answer:** Find every [number hidden] in the site tree, replace it, and screenshot the header, the contact page and one listing.

### Every Property Finder listing carries his [number hidden] number

- **The question:** Bulk contact-phone change on 107 live listings. It needs his yes and it needs credits, so it waits for both.
- **Lane:** listings-growth · **waiting:** 1d 23h · **source:** instinct_todo todo-01M9Z8T497T7AW31ZFTQA89GK8
- **Next action after his answer:** none written

### Two work emails, one personal, all secured, Drive split to match

- **The question:** Needs his re-auth on the two work mailboxes before anything can be secured or split.
- **Lane:** data-core · **waiting:** 1d 23h · **source:** instinct_todo todo-01M9XQFMNJP7SJCSW3WCY47VHF
- **Next action after his answer:** none written

### Training modules and their videos, built from the Drive material

- **The question:** Obtain access to the Drive folder containing the source material so the module list can be populated and the actual content for Module 1 can be created.
- **Lane:** admin-console · **waiting:** 1d 23h · **source:** instinct_todo todo-01M9ZDVTJCFZYPBE898C6VDCJM
- **Next action after his answer:** Review the training material on the Drive, write the module list, and build module 1 end to end.

### Employee morning screen in the admin: clients, matching units, WhatsApp

- **The question:** A person must log into the production admin console, view /admin/today, confirm which of the three items is missing, implement the code/UI change, test, and deploy.
- **Lane:** admin-console · **waiting:** 1d 23h · **source:** instinct_todo todo-01M9THKCDGBCABH6GJB50M3NTE
- **Next action after his answer:** Open /admin/today on production and fix the first gap against his three asks: clients, matching units, WhatsApp button.

### Admin screens verified on production, not just merged

- **The question:** A person must log into the production environment, take screenshots of each admin screen, and fill in the template with the actual images and status.
- **Lane:** admin-console · **waiting:** 1d 23h · **source:** instinct_todo todo-01MA6RFW3GQSK508ZDJV0K5HDS
- **Next action after his answer:** Screenshot the admin screens on production and list the ones that are dead or empty, as one sheet.

### قاعدة الموافقة على رسائل الواتساب: ١٠٠٥٧ رسالة مستنية

- **The question:** 6,161 messages are queued and none is approved. How does he want to approve: a sample of 20, a whole batch by rule, or line by line?
- **Lane:** whatsapp-channel · **waiting:** 1d 23h · **source:** instinct_todo todo-01MADFMSCFSM9HJTZ8R63SRQPD
- **Next action after his answer:** none written

### The 38 duplicate listings created today by the ingest bug

- **The question:** 38 rows the ingest bug created today: archive them (never delete) and add the check that refuses the next one? One yes.
- **Lane:** data-core · **waiting:** 1d 23h · **source:** instinct_todo todo-01MAD17XX661ZVQ5CWW6EEGYJ5
- **Next action after his answer:** none written

### Reel poster set for Facebook and Instagram

- **The question:** A designer must create the actual poster graphics and capture the combined screenshot.
- **Lane:** listings-growth · **waiting:** 1d 23h · **source:** instinct_todo todo-01MA5DYN1TZKMYRV65P4A3R48G
- **Next action after his answer:** Build the six 1080x1920 posters in the card identity and screenshot the set as one sheet.

### WhatsApp chat exports turned into units

- **The question:** He is exporting the chats himself from the phone. The parser is ready and has nothing to read until the exports land.
- **Lane:** data-core · **waiting:** 1d 23h · **source:** instinct_todo todo-01MA5HM2Y9TJVDF67YA970XCWE
- **Next action after his answer:** none written

### AWS Agent Toolkit set up for his repo

- **The question:** Everything that needs no account is done. It stops on the AWS credential only he can create, and the page that says where it goes.
- **Lane:** automation · **waiting:** 1d 23h · **source:** instinct_todo todo-01MA5GS1TBPAP76SEG3E4TDCF7
- **Next action after his answer:** none written

### Top corner shading on the framed card settled

- **The question:** A or B: does the top-corner shading stop at the badge or run behind it? Two renders are ready.
- **Lane:** site-frontend · **waiting:** 1d 23h · **source:** instinct_todo todo-01MA5DT61P9PKT0ZC02K7865WF
- **Next action after his answer:** none written

### One source of truth: the same number in the sheet, Supabase, the site, the map and the inventory

- **The question:** His condition for retiring the old workbook is that the five counts match. He has to accept the proof before the workbook is retired.
- **Lane:** data-core · **waiting:** 1d 23h · **source:** instinct_todo todo-01MA4Q4BPJNXEDHGSDYHVDW1EH
- **Next action after his answer:** none written

### Lead reminders working again, and the 37,201 duplicates decided

- **The question:** 37,201 duplicate Auto-timer rows: archive them (the never-delete rule allows archive, not delete) or keep them? One word from him and it is done.
- **Lane:** automation · **waiting:** 1d 23h · **source:** instinct_todo todo-01MA3VA3W7QDG66CADMJ7QV8YP
- **Next action after his answer:** none written

### One shared Drive folder as our working space, Gmail reconnected

- **The question:** Gmail access is revoked and only he can reconnect it. One click in the console unblocks the rest.
- **Lane:** data-core · **waiting:** 1d 23h · **source:** instinct_todo todo-01M9RZP4PNVY7BS6J6VQY4ZNHE
- **Next action after his answer:** none written

## Already decided — do not ask again

| When | Decision | Area | Why |
|---|---|---|---|
| 2026-12-23 | مفيش رقم ولا حالة ولا لينك يدخل تقرير قبل ما يتقرأ من المصدر اللي بيملكه، النهاردة — وتقرير أي agent مش دليل، ولما أعرف إن حاجة هتطلع غلط أوقفها قبل ما تحصل | rules | تلات مرات في ليلة 22 ديسمبر، ومرة تانية في 23 ديسمبر والمرة دي الرقم كان جاي من تقرير agent مش من ملاحظاتي: 11,027 failed sends و34,627 reminder من غير مستقبل، والاتنين غلط، وكمان 1,287 و280 في بريف 09:00 محدش عرف يطلعهم من فرق بين snapshotين. الرقم اللي بيتكتب من غير مصدر بيوصل له شكله حقيقة. |
| 2026-12-23 | Reasons on the held-units queue must read as separate words, on every row and at every count | admin-console | Some rows looked separated only where the bidi algorithm happened to break the text, so the same column read differently row to row; inline styles cannot be missing from a stylesheet |
| 2026-12-23 | On the held-units queue, show the publish gate's own reason for each row instead of only the queue's rule | admin-console | The queue's rule is photo/phone, which is not the question the gate answered: a row can carry a photo and still be held for no_size, and a reviewer told 'photo' goes to fix the wrong thing |
| 2026-12-23 | Every guard CI does not run is a rule nobody enforces; give every rule one state with its evidence | automation | main a019c63 -> the gap main named at 00:43: a green guard CI never runs is not enforcement |
| 2026-12-22 | Activate all seven fleet agents with a declared job and title each | data-core | Six of the seven fleet agents had registry rows but no declared job or Brain read on record, so agent-run.yml could only execute analytics |
| 2026-12-22 | أي اجنت أو بوت عنده توكن مجاني ومفيش وراه تاسك محدد، يا يدور على وحدات ملاك على النت يا يعمل بحث يفيد الشغل — منافس أو طريقة تشغيل أو تسويق | research | الوحيد اللي بيصرف التوكنز المجانية كان idle-self-improve، شغال 03:30 على جهازه هو، وكل مخرجاته عن الكود نفسه: harness و RAG وOSS radar — ولا مرة بحث على النت عن وحدة أو منطقة أو منافس، فكل الملاك اللي في الدفتر هما اللي كلّمونا الأول |
| 2026-12-21 | المسار المؤقت يتشال بعد ما يشتغل | admin-console | مسار بيرجّع أسرار الـWorker مايصحّش يفضل موجود بعد الاستخدام؛ أول استخدام بينهي الحاجة الوحيدة اللي كان بيخدمها |
| 2026-12-21 | التجهيز على جهازه لازم يبقى لصقة واحدة، مش خمس خطوات | admin-console | الـWorker مش بيطلّع أسراره، والمستخدم رفض يمشي على قايمة خطوات؛ فالحل مسار بيقرا بيئة الـWorker نفسها ويتقفل بعد استخدام واحد بدل ما الأسرار تتنسخ بإيد |
| 2026-12-20 | بوت متابعة العملاء: كل عميل، كل يوم — على Hermes على جهازه مش وكيل جوه الريبو | outreach | كل عميل كل يوم محتاج ذاكرة عبر الأسابيع وحدود بتتنفذ في الداتابيز مش في البرومبت: مفيش سعر مخترع، مفيش وحدة مش منشورة، مفيش إرسال من غير اعتماد، ومفيش رسالتين في أسبوع |
| 2026-12-20 | Make reading the Brain mandatory: it exists, and nothing makes anyone open it | agents | the Brain was a document, and a document nothing opens is paper: tools entered the repo and worked without it, which is why he said nobody reads it |
| 2026-12-20 | Prove one agent working from the beginning to the end on a real change, with evidence it actually ran, not a log | agents | seven registry rows with nothing running them are a promise, not a fleet; a row in agent_executions is proof a run happened, and a committed report is a number somebody else can open |
| 2026-12-20 | Give Instinct hands on his PC: OpenClaw reaches the task board through its own narrow door | admin-console | /api/admin/tasks admits a bearer only through TASKS_API_TOKEN or CRON_SECRET, and both grant full manager rights over the whole register - neither belongs on a desktop |
| 2026-12-20 | Enforce whatsapp-channel guards and pin OpenWA to v4.76.0 | whatsapp-channel | v5.15.2 silently dropped qrCallback/statusFind; dispatch exited 0 when all sends failed; group replies lacked phone redaction |
| 2026-12-20 | The map shows a number on the pin, opens clean, and keeps the filter behind one button | site | 45 pins reading RENT EGP 65,000 / RESALE EGP 2,875,000 turned the map into a wall of text, and the filter row sat open across the top of it |
| 2026-12-20 | No two workers on the same work | agents | CODEOWNERS assigned everything to one account, so GitHub could not enforce a boundary; the lane guard checks the pull request itself |
