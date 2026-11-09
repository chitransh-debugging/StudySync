-- Last 6 sessions: what state did the tangled test leave?
SELECT id, status, started_at, ended_at, break_ends_at, last_seen_at
FROM study_sessions
WHERE user_id = (SELECT id FROM users WHERE email = 'chitransh@test.com')
ORDER BY id DESC LIMIT 6;

-- Orphaned open segments on ENDED sessions (want: 0 rows after Rule 0)
SELECT g.id, g.session_id, s.status, g.started_at, g.ended_at
FROM study_segments g
JOIN study_sessions s ON s.id = g.session_id
WHERE g.ended_at IS NULL AND s.status = 'ENDED';