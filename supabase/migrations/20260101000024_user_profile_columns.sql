-- These are shared profile strings. Role-specific fields and legacy aliases stay in data.
lock table public.users in access exclusive mode;

do $$
begin
  if (select tgenabled from pg_trigger where tgrelid = 'public.users'::regclass
      and tgname = 'set_updated_at' and not tgisinternal) is distinct from 'O' then
    raise exception 'Unexpected set_updated_at trigger state on users';
  end if;
  if exists (
    select 1 from public.users u
    cross join unnest(array[
      'addressLine1', 'addressLine2', 'city', 'state', 'country', 'postalCode',
      'bio', 'currentRole', 'highestDegreeHeld', 'fieldOfStudy', 'yearsOfExperience',
      'linkedinUrl', 'instagramHandle', 'youtubeChannel', 'websiteUrl', 'professionalHeadline'
    ]) k
    where jsonb_typeof(u.data) is distinct from 'object'
       or (u.data ? k and jsonb_typeof(u.data->k) not in ('string', 'null'))
  ) then
    raise exception 'Unexpected user profile JSON value type' using errcode = '22023';
  end if;
end $$;

alter table public.users
  add column address_line1 text,
  add column address_line2 text,
  add column city text,
  add column state text,
  add column country text,
  add column postal_code text,
  add column bio text,
  add column "current_role" text,
  add column highest_degree_held text,
  add column field_of_study text,
  add column years_of_experience text,
  add column linkedin_url text,
  add column instagram_handle text,
  add column youtube_channel text,
  add column website_url text,
  add column professional_headline text;

alter table public.users disable trigger set_updated_at;
update public.users set
  address_line1 = data->>'addressLine1',
  address_line2 = data->>'addressLine2',
  city = data->>'city',
  state = data->>'state',
  country = data->>'country',
  postal_code = data->>'postalCode',
  bio = data->>'bio',
  "current_role" = data->>'currentRole',
  highest_degree_held = data->>'highestDegreeHeld',
  field_of_study = data->>'fieldOfStudy',
  years_of_experience = data->>'yearsOfExperience',
  linkedin_url = data->>'linkedinUrl',
  instagram_handle = data->>'instagramHandle',
  youtube_channel = data->>'youtubeChannel',
  website_url = data->>'websiteUrl',
  professional_headline = data->>'professionalHeadline',
  data = data - array[
    'addressLine1', 'addressLine2', 'city', 'state', 'country', 'postalCode',
    'bio', 'currentRole', 'highestDegreeHeld', 'fieldOfStudy', 'yearsOfExperience',
    'linkedinUrl', 'instagramHandle', 'youtubeChannel', 'websiteUrl', 'professionalHeadline'
  ]
where data ?| array[
  'addressLine1', 'addressLine2', 'city', 'state', 'country', 'postalCode',
  'bio', 'currentRole', 'highestDegreeHeld', 'fieldOfStudy', 'yearsOfExperience',
  'linkedinUrl', 'instagramHandle', 'youtubeChannel', 'websiteUrl', 'professionalHeadline'
];
alter table public.users enable trigger set_updated_at;
