-- Instagram 소개 캐릭터: 슬라이드마다 캐릭터가 말풍선으로 내용을 소개한다.
-- 캐릭터 그림(배경 제거한 PNG)은 aio-instagram 버킷에 저장하고 경로만 회사 설정에 둔다.
alter table public.aio_company_settings add column if not exists instagram_mascot_path text;

update storage.buckets
set allowed_mime_types = array['image/jpeg', 'image/png']
where id = 'aio-instagram';
