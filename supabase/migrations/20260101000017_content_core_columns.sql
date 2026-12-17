-- Promote content fields used by the application out of the document overflow.
-- Abort rather than converting unexpected historical JSON types.
do $$
declare
  item record;
  invalid boolean;
begin
  for item in
    select * from (values
      ('programs', array['language','shortDescription','longDescription','details','videoUrl']),
      ('events', array['language','shortDescription','longDescription','details','videoUrl']),
      ('assessments', array['language','shortDescription','longDescription','assessmentContext',
        'assessmentBenefit','analysisPrompt','questionGenerationPrompt'])
    ) as fields(table_name, keys)
  loop
    execute format(
      'select exists (select 1 from public.%I, unnest($1::text[]) k
        where data ? k and jsonb_typeof(data->k) not in (''string'', ''null''))',
      item.table_name
    ) into invalid using item.keys;
    if invalid then
      raise exception 'Unexpected JSON value type in public.%', item.table_name;
    end if;
  end loop;
end $$;

alter table public.programs
  add column language text,
  add column short_description text,
  add column long_description text,
  add column details text,
  add column video_url text;

alter table public.events
  add column language text,
  add column short_description text,
  add column long_description text,
  add column details text,
  add column video_url text;

alter table public.assessments
  add column language text,
  add column short_description text,
  add column long_description text,
  add column assessment_context text,
  add column assessment_benefit text,
  add column analysis_prompt text,
  add column question_generation_prompt text;

alter table public.programs disable trigger set_updated_at;
alter table public.events disable trigger set_updated_at;
alter table public.assessments disable trigger set_updated_at;

update public.programs set
  language = data->>'language',
  short_description = data->>'shortDescription',
  long_description = data->>'longDescription',
  details = data->>'details',
  video_url = data->>'videoUrl',
  data = data - array['language','shortDescription','longDescription','details','videoUrl'];

update public.events set
  language = data->>'language',
  short_description = data->>'shortDescription',
  long_description = data->>'longDescription',
  details = data->>'details',
  video_url = data->>'videoUrl',
  data = data - array['language','shortDescription','longDescription','details','videoUrl'];

update public.assessments set
  language = data->>'language',
  short_description = data->>'shortDescription',
  long_description = data->>'longDescription',
  assessment_context = data->>'assessmentContext',
  assessment_benefit = data->>'assessmentBenefit',
  analysis_prompt = data->>'analysisPrompt',
  question_generation_prompt = data->>'questionGenerationPrompt',
  data = data - array['language','shortDescription','longDescription','assessmentContext',
    'assessmentBenefit','analysisPrompt','questionGenerationPrompt'];

alter table public.programs enable trigger set_updated_at;
alter table public.events enable trigger set_updated_at;
alter table public.assessments enable trigger set_updated_at;
