-- ═══════════════════════════════════════════════════════════════════════════
-- 20261222_102 — THE TRAINING & RECRUITMENT CYCLE
--
-- Ahmed, 18 Dec 14:33: the training and the recruitment belong inside the
-- admin management section, not in a folder of files. A new employee moves
-- through training inside the admin, and recruitment feeds it.
--
-- Before this migration the admin had recruitment only: public.career_applications
-- (read through the `applicants` view) with the stage workflow and a one-click
-- onboarding that queues a WhatsApp message and flips the row to 'hired'.
-- Nothing carried a person from "hired" into training, and no module list
-- existed in the database at all.
--
-- Additive only — no existing column or row is touched:
--   public.training_modules   the ordered curriculum: what each module teaches,
--                             the carrier that carries it (video / document /
--                             checklist), and the gap where no carrier exists.
--   public.training_trainees  one row per person in training, optionally tied to
--                             the career_applications row that produced them.
--   public.training_progress  one row per (trainee, module): not_started →
--                             in_progress → done | failed, with the score,
--                             who verified it and when.
--
-- A trigger seeds the full progress matrix the moment a trainee is created, so
-- "hired" cannot land in a half-initialised state and the console never has to
-- invent rows on read.
--
-- The 14 modules are the training list that already exists in the hiring pack
-- (docs/hiring-pack.md, section «التدريب: ١٤ وحدة»), extracted from Ahmed's own
-- material. Nothing is invented: where no video or document exists in his
-- Drive, carrier_kind stays 'none' and gap_note says so, so the console shows
-- the gap instead of hiding it.
-- ═══════════════════════════════════════════════════════════════════════════

create extension if not exists "pgcrypto";

-- ── 1. the curriculum ──────────────────────────────────────────────────────
create table if not exists public.training_modules (
  id                 uuid primary key default gen_random_uuid(),
  seq                integer not null unique,
  code               text    not null unique,
  title_ar           text    not null,
  title_en           text    not null,
  teaches_ar         text    not null,
  teaches_en         text    not null,
  carrier_kind       text    not null default 'none'
                     check (carrier_kind in ('video', 'document', 'checklist', 'none')),
  carrier_title_ar   text,
  carrier_title_en   text,
  carrier_url        text,
  carrier_drive_id   text,
  minutes            integer,
  prerequisite_codes text[]  not null default '{}',
  gap_note           text,
  is_active          boolean not null default true,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

comment on table public.training_modules is
  'The ordered training curriculum for new Sierra Estates employees. Order is seq. carrier_* names the video or document that actually carries the module; carrier_kind = none means no carrier exists yet and gap_note says what is missing.';

-- ── 2. the people ──────────────────────────────────────────────────────────
-- career_applications.id is TEXT in production, not uuid: verified on
-- 2026-12-22 in the dashboard SQL editor for project tyubilswpgmyjiaiyogh
-- (information_schema.columns -> career_applications.id = text). The first
-- version of this migration typed applicant_id as uuid and the chain stopped
-- at 42804: 'Key columns applicant_id and id are of incompatible types: uuid
-- and text'. applicant_id matches the real column.
create table if not exists public.training_trainees (
  id           uuid primary key default gen_random_uuid(),
  applicant_id text references public.career_applications(id) on delete set null,
  full_name    text not null,
  phone        text,
  role         text,
  team_lead    text,
  status       text not null default 'in_training'
               check (status in ('in_training', 'completed', 'paused', 'withdrawn')),
  started_at   timestamptz not null default now(),
  completed_at timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

-- One trainee per application: onboarding the same applicant twice reuses the row.
create unique index if not exists training_trainees_applicant_uidx
  on public.training_trainees (applicant_id)
  where applicant_id is not null;

comment on table public.training_trainees is
  'A person moving through the training cycle. applicant_id links back to the career_applications row that produced them, so recruitment feeds training without a second list of names.';

-- ── 3. the progress matrix ─────────────────────────────────────────────────
create table if not exists public.training_progress (
  id           uuid primary key default gen_random_uuid(),
  trainee_id   uuid not null references public.training_trainees(id) on delete cascade,
  module_id    uuid not null references public.training_modules(id) on delete cascade,
  status       text not null default 'not_started'
               check (status in ('not_started', 'in_progress', 'done', 'failed')),
  score        integer check (score is null or (score >= 0 and score <= 100)),
  verified_by  text,
  notes        text,
  completed_at timestamptz,
  updated_at   timestamptz not null default now(),
  unique (trainee_id, module_id)
);

comment on table public.training_progress is
  'One row per trainee per module. Seeded by trigger when a trainee is created so the matrix is complete from the first render.';

-- ── 4. keep updated_at honest ──────────────────────────────────────────────
create or replace function public.training_touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_training_modules_touch on public.training_modules;
create trigger trg_training_modules_touch
  before update on public.training_modules
  for each row execute function public.training_touch_updated_at();

drop trigger if exists trg_training_trainees_touch on public.training_trainees;
create trigger trg_training_trainees_touch
  before update on public.training_trainees
  for each row execute function public.training_touch_updated_at();

-- ── 5. seed the matrix on enrollment ───────────────────────────────────────
create or replace function public.training_seed_progress()
returns trigger language plpgsql as $$
begin
  insert into public.training_progress (trainee_id, module_id, status)
  select new.id, m.id, 'not_started'
    from public.training_modules m
   where m.is_active
  on conflict (trainee_id, module_id) do nothing;
  return new;
end;
$$;

drop trigger if exists trg_training_seed_progress on public.training_trainees;
create trigger trg_training_seed_progress
  after insert on public.training_trainees
  for each row execute function public.training_seed_progress();

-- ── 6. a trainee who finishes every module is completed ────────────────────
create or replace function public.training_maybe_complete()
returns trigger language plpgsql as $$
declare
  remaining integer;
begin
  if new.status <> 'done' then
    return new;
  end if;

  select count(*)
    into remaining
    from public.training_progress p
    join public.training_modules m on m.id = p.module_id
   where p.trainee_id = new.trainee_id
     and m.is_active
     and p.status <> 'done';

  if remaining = 0 then
    update public.training_trainees
       set status = 'completed', completed_at = coalesce(completed_at, now())
     where id = new.trainee_id
       and status = 'in_training';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_training_maybe_complete on public.training_progress;
create trigger trg_training_maybe_complete
  after update of status on public.training_progress
  for each row execute function public.training_maybe_complete();

-- ── 7. RLS: the console reads through the server (service role) ────────────
alter table public.training_modules  enable row level security;
alter table public.training_trainees enable row level security;
alter table public.training_progress enable row level security;

-- Staff (authenticated) may read; nobody writes from the browser. The admin API
-- holds the service role and is the only writer.
drop policy if exists training_modules_staff_read on public.training_modules;
create policy training_modules_staff_read on public.training_modules
  for select to authenticated using (true);

drop policy if exists training_trainees_staff_read on public.training_trainees;
create policy training_trainees_staff_read on public.training_trainees
  for select to authenticated using (true);

drop policy if exists training_progress_staff_read on public.training_progress;
create policy training_progress_staff_read on public.training_progress
  for select to authenticated using (true);

-- ── 8. the curriculum itself ───────────────────────────────────────────────
insert into public.training_modules
  (seq, code, title_ar, title_en, teaches_ar, teaches_en,
   carrier_kind, carrier_title_ar, carrier_title_en, carrier_url, carrier_drive_id,
   minutes, prerequisite_codes, gap_note)
values
  (1, 'M01', 'الشركة وإحنا بنبيع إيه', 'The company and what we sell',
   'السيستم من المالك للعميل، وإزاي الأربع محركات بيمشوا مع بعض.',
   'The owner-to-client system and how the four engines run together.',
   'document', 'دليل الموظف الشامل — سييرا بلو', 'Comprehensive employee guide',
   'https://docs.google.com/document/d/19rAVf4rmPXFKPfdzMAr69Xay_dyrT13f7DQ23EOjdX0/edit',
   '19rAVf4rmPXFKPfdzMAr69Xay_dyrT13f7DQ23EOjdX0', 45, '{}', null),

  (2, 'M02', 'مالك من الأرقام اللي عندنا', 'Owner from the numbers we already hold',
   'أول مكالمة، سكريبت الاعتراض، وكلمة الوقف.',
   'The first call, the objection script and the stop word.',
   'document', 'دليل مكالمات المبيعات العقارية', 'Real-estate sales calls guide',
   'https://docs.google.com/document/d/131IFxrgQuwpiUtsF9uFcBlZl-g419moiovSgoWYMGGo/edit',
   '131IFxrgQuwpiUtsF9uFcBlZl-g419moiovSgoWYMGGo', 40, '{M01}',
   'No recording of a real first owner call exists in the Drive; the guide carries it as text only.'),

  (3, 'M03', 'مالك من منصات الإعلانات', 'Owner from the ad platforms',
   'Property Finder وOLX، وإزاي تفرق مالك حقيقي من بروكر.',
   'Property Finder and OLX, and how to tell a real owner from a broker.',
   'video', 'البحث عن الوحدات للفريق', 'Searching units for the team',
   'https://drive.google.com/file/d/1fLsMAKG9-YsYmBPwlxjzY7sZ_66U_Ku7/view',
   '1fLsMAKG9-YsYmBPwlxjzY7sZ_66U_Ku7', 35, '{M01}', null),

  (4, 'M04', 'استلام وحدة على الواتساب', 'Receiving a unit on WhatsApp',
   'من الرسالة للوحدة المسجلة.',
   'From the WhatsApp message to a registered unit.',
   'video', 'كيفية إضافة الوحدات على الواتساب مع تعديل المحتوى', 'Adding units on WhatsApp with content edits',
   'https://drive.google.com/file/d/1UiC-U9oNeYmsZaqw3zTgaK-f7cwp6EFp/view',
   '1UiC-U9oNeYmsZaqw3zTgaK-f7cwp6EFp', 40, '{M01}', null),

  (5, 'M05', 'التسجيل والتكويد على صفحتنا', 'Registering and coding a unit on our page',
   'تلزق رسالة المالك، النظام يقراها، تصحح، والكود يطلع.',
   'Paste the owner message, let the system read it, correct it, and the code comes out.',
   'document', 'إجراء استلام الوحدة وتكويدها — مسودة 1', 'Unit intake and coding procedure — draft 1',
   'https://docs.google.com/document/d/1naH1f76CLN1DlJh3aDvFpT1lifmaA2uBkdSrINT-ijA/edit',
   '1naH1f76CLN1DlJh3aDvFpT1lifmaA2uBkdSrINT-ijA', 30, '{M04}', null),

  (6, 'M06', 'التكرار والصور وبوابة النشر', 'Duplicates, photos and the publish gate',
   'ليه الوحدة بتقعد مراجعة بدل ما تتنشر.',
   'Why a unit sits in review instead of publishing.',
   'none', null, null, null, null, 25, '{M05}',
   'No video or document in the Drive covers the publish gate; the only trace is the intake procedure draft.'),

  (7, 'M07', 'وحدات البروكرز والجروبات', 'Broker and group units',
   'تقرا الرسالة، تحكم، وتسجل من غير ما تسحب رقم البروكر لحقل عام.',
   'Read the message, judge it, and register without pulling a broker number into a public field.',
   'none', null, null, null, null, 25, '{M05}',
   'No carrier in the Drive. Needs a recording of a real broker message being read and judged.'),

  (8, 'M08', 'الـCRM: ١٠ مراحل وطابور المتابعة', 'The CRM: ten stages and the follow-up queue',
   'إيه اللي بينقل الليد من مرحلة للي بعدها.',
   'What moves a lead from one stage to the next.',
   'none', null, null, null, null, 45, '{M02}',
   'No carrier in the Drive. The sales track cannot start without it.'),

  (9, 'M09', 'البوت: بيرد على إيه وامتى تاخد انت', 'The bot: what it answers and when you take over',
   'المحادثة الحقيقية، والتسليم بوعد الساعة.',
   'A real conversation, and the handover on the one-hour promise.',
   'none', null, null, null, null, 30, '{M08}',
   'No carrier in the Drive.'),

  (10, 'M10', 'المعاينات والتوزيع', 'Viewings and distribution',
   'الحجز، والإشعار لصاحب الشركة وقائد الفريق والمستشار.',
   'Booking, and the notification to the owner, the team lead and the advisor.',
   'none', null, null, null, null, 30, '{M08}',
   'No carrier in the Drive.'),

  (11, 'M11', 'الإقفال والعقد وعمولتك', 'Closing, the contract and your commission',
   'الحجز، العقد، التسليم، وحساب العمولة بالحساب.',
   'Reservation, contract, handover, and the commission worked through on paper.',
   'none', null, null, null, null, 45, '{M10}',
   'No carrier in the Drive. The commission figures are still unresolved in writing, so this module cannot be recorded until the pay scheme is settled.'),

  (12, 'M12', 'القواعد والخصوصية', 'Rules and privacy',
   'أرقام الملاك والبروكرز متطلعش لعميل ولا لصفحة عامة، والوقف بيتنفذ من أول كلمة.',
   'Owner and broker numbers never reach a client or a public page, and a stop is executed on the first word.',
   'document', 'المرجع التشغيلي الموحد: ميثاق الأخلاقيات وSOP', 'Unified operations reference: ethics charter and SOPs',
   'https://docs.google.com/document/d/1QLSRVZKo2DM261Ijl2XmWdpxpEA4xyTi1bYvXRBAUM4/edit',
   '1QLSRVZKo2DM261Ijl2XmWdpxpEA4xyTi1bYvXRBAUM4', 30, '{M01}', null),

  (13, 'M13', 'يومك: استاند أب ٩ والأرقام', 'Your day: the 9am stand-up and the numbers',
   'إيه اللي بتعمله من ٩ لـ ٨، والأرقام اللي قائد الفريق بيقراها كل صبح.',
   'What you do from 9 to 8, and the numbers the team lead reads every morning.',
   'document', 'دليل مؤشرات الأداء ومعايير التواصل العقاري', 'KPI and communication standards guide',
   'https://docs.google.com/document/d/16NEmyiRIxtv4vbEfrt8bPhqrPs_La9ifcJwscAXAipI/edit',
   '16NEmyiRIxtv4vbEfrt8bPhqrPs_La9ifcJwscAXAipI', 20, '{M01}', null),

  (14, 'M14', 'الإعلان على Property Finder', 'Advertising on Property Finder',
   'بناء الإعلان، والكود اللي بيرجع الليد لقناته.',
   'Building the ad, and the code that routes the lead back to its channel.',
   'video', 'كيفية عمل إعلان على بروبرتي فيندر', 'Creating an ad on Property Finder',
   'https://drive.google.com/file/d/1DXZq3PvsLD7PuogLBYocqgGGyZBgfJGl/view',
   '1DXZq3PvsLD7PuogLBYocqgGGyZBgfJGl', 35, '{M03}', null)
on conflict (code) do nothing;
