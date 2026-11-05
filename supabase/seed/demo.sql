-- Demo seed — a fictional student so the dashboard has something to show.
-- Run after all migrations (node scripts/apply-migration.mjs supabase/seed/demo.sql).
-- Everything here is made up. user_id must match src/lib/userId.ts.

insert into profile (
  user_id, current_city, target_city, target_date, occupation, studies,
  languages, about, key_dates, facts
) values (
  'eduardo', 'Springfield', null, null,
  'Student',
  'BA Geography',
  '["English"]'::jsonb,
  'Demo profile. A made-up geography student.',
  '[{"label":"Capstone presentation","date":"2027-04-20"}]'::jsonb,
  '{}'::jsonb
)
on conflict (user_id) do nothing;

insert into resume (user_id, full_text) values (
  'eduardo',
  $resume$Demo Student
Education: BA Geography.
Skills: Excel, GIS.
Experience:
- Front desk, campus library.
- Map room assistant.$resume$
)
on conflict (user_id) do nothing;

do $seed$
declare plan uuid;
begin
  if not exists (select 1 from paths where user_id = 'eduardo' and title = 'Capstone project') then
    insert into paths (user_id, title, description, milestones, progress, status, target_date, category)
    values (
      'eduardo', 'Capstone project', 'Map every bike rack on campus and write it up.',
      '[{"label":"Pick a question","done":true},{"label":"Collect the data","done":false,"date":"2027-02-12"},{"label":"First full draft","done":false,"date":"2027-03-26"}]'::jsonb,
      33, 'active', '2027-04-20', 'academic'
    )
    returning id into plan;

    insert into paths (user_id, parent_id, title, milestones, progress, status, category) values
      ('eduardo', plan, 'Emergency fund',
       '[{"label":"Set a monthly savings target","done":true},{"label":"Save one month of rent","done":false}]'::jsonb,
       50, 'active', 'finance');
  end if;
end
$seed$;

insert into applications
  (user_id, kind, org, title, field, location, language, status, deadline, fit_notes)
values
  ('eduardo', 'job', 'Acme Maps', 'Junior GIS Analyst', 'Mapping', 'Springfield', 'English', 'applied', '2027-01-31', 'Uses the same tools as the capstone.'),
  ('eduardo', 'job', 'Example City Planning', 'Planning Assistant', 'Planning', 'Springfield', 'English', 'researching', '2027-02-15', 'Good first job.'),
  ('eduardo', 'campus_job', 'Example University', 'Library Desk Assistant', 'Library', 'Springfield', 'English', 'applied', null, 'Evening shifts.')
on conflict (user_id, org, title) do nothing;

insert into tasks (user_id, title, urgency, domain, due_date) values
  ('eduardo', 'Finish problem set 6', 'today', 'school', current_date),
  ('eduardo', 'Draft the capstone outline', 'week', 'school', current_date + 5),
  ('eduardo', 'Renew library card', 'inbox', 'personal', null),
  ('eduardo', 'Review monthly budget', 'week', 'finance', current_date + 3);

insert into journal_entries (user_id, entry_date, text, mood, source) values
  ('eduardo', current_date - 1, 'Good study session in the morning; gym after class.', 'good', 'web');
