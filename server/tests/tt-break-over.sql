UPDATE study_sessions SET break_ends_at = now() - interval '31 minutes'
WHERE status = 'ACTIVE' AND break_ends_at IS NOT NULL
  AND user_id = (SELECT id FROM users WHERE email = 'chitransh@test.com');