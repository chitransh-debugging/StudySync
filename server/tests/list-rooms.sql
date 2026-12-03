SELECT r.id, r.code, r.name,
       (SELECT COUNT(*) FROM room_members m WHERE m.room_id = r.id) AS members,
       (SELECT COUNT(*) FROM tasks t   WHERE t.room_id = r.id)   AS room_tasks
FROM rooms r
ORDER BY r.id;