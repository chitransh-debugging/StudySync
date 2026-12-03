# rooms-attacks.ps1 - hostile suite for the rooms API (Phase 2, Part 4b)
# Run from repo root while T1 is up:
#   powershell -ExecutionPolicy Bypass -File .\server\tests\rooms-attacks.ps1
# ASCII only in this file (PowerShell 5.1).

$BASE = 'http://localhost:5000'
$script:pass = 0
$script:fail = 0

function Check($name, $ok, $detail) {
  if ($ok) {
    $script:pass++
    Write-Host ('PASS  ' + $name)
  } else {
    $script:fail++
    Write-Host ('FAIL  ' + $name + '   -> ' + $detail)
  }
}

function Login($email) {
  $body = @{ email = $email; password = 'password123' } | ConvertTo-Json
  $r = Invoke-RestMethod -Uri ($BASE + '/api/auth/login') -Method Post -ContentType 'application/json' -Body $body
  return $r.token
}

function Api($method, $path, $token, $body) {
  # Never throws. Returns @{ status = <int>; data = <parsed json or $null> }
  try {
    $headers = @{ Authorization = 'Bearer ' + $token }
    if ($null -ne $body) {
      $resp = Invoke-WebRequest -Uri ($BASE + $path) -Method $method -Headers $headers -ContentType 'application/json' -Body ($body | ConvertTo-Json) -UseBasicParsing
    } else {
      $resp = Invoke-WebRequest -Uri ($BASE + $path) -Method $method -Headers $headers -UseBasicParsing
    }
    $data = $null
    if ($resp.Content) { $data = $resp.Content | ConvertFrom-Json }
    return @{ status = [int]$resp.StatusCode; data = $data }
  } catch {
    $status = 0
    $data = $null
    if ($_.Exception.Response) {
      $status = [int]$_.Exception.Response.StatusCode
    }
    # PS 5.1 quirk: the error BODY lives in ErrorDetails.Message because
    # Invoke-WebRequest already consumed the response stream.
    if ($_.ErrorDetails -and $_.ErrorDetails.Message) {
      try { $data = $_.ErrorDetails.Message | ConvertFrom-Json } catch { }
    }
    if ($null -eq $data -and $_.Exception.Response) {
      try {
        $reader = New-Object System.IO.StreamReader($_.Exception.Response.GetResponseStream())
        $raw = $reader.ReadToEnd()
        if ($raw) { $data = $raw | ConvertFrom-Json }
      } catch { }
    }
    return @{ status = $status; data = $data }
  }
}

Write-Host '--- rooms-attacks ---'

# Users: A (chitransh), B (rahul), M (mira - registered fresh if needed)
$ta = Login 'chitransh@test.com'
$tb = Login 'rahul@test.com'

$mreg = Api 'Post' '/api/auth/register' $null @{ name = 'Mira'; email = 'mira@test.com'; password = 'password123'; timezone = 'Asia/Kolkata' }
$tm = $null
if ($mreg.status -eq 201) { $tm = $mreg.data.token }
if ($null -eq $tm) { $tm = Login 'mira@test.com' }
if ($null -eq $tm) { Write-Host 'ABORT: could not get outsider token'; exit 1 }

# No active sessions for A/B (ignore errors)
Api 'Post' '/api/timer/end' $ta $null | Out-Null
Api 'Post' '/api/timer/end' $tb $null | Out-Null

# A creates two throwaway rooms
$r1 = Api 'Post' '/api/rooms' $ta @{ name = 'Attack Room' }
$rid  = $r1.data.room.id
$code = $r1.data.room.code
$r2 = Api 'Post' '/api/rooms' $ta @{ name = 'Attack Room 2' }
$rid2  = $r2.data.room.id
$code2 = $r2.data.room.code
Check 'A creates two rooms (201 x2)' ($r1.status -eq 201 -and $r2.status -eq 201) ("statuses: $($r1.status), $($r2.status)")

# 1. unknown code
$r = Api 'Post' '/api/rooms/join' $tb @{ code = 'ZZZZZZ' }
Check 'join unknown code -> 404 No room with that code' ($r.status -eq 404 -and $r.data.error -match 'No room') ("status $($r.status), error: $($r.data.error)")

# 2. code normalization: lowercase + surrounding spaces still joins
$messy = '  ' + $code.ToLower() + '  '
$r = Api 'Post' '/api/rooms/join' $tb @{ code = $messy }
Check 'join with lowercase+spaces code -> 200' ($r.status -eq 200) ("status $($r.status), error: $($r.data.error)")

# 3. double join is idempotent
$r = Api 'Post' '/api/rooms/join' $tb @{ code = $code }
$list = Api 'Get' '/api/rooms' $tb $null
$mine = $list.data.rooms | Where-Object { $_.id -eq $rid }
Check 'double join idempotent (200, count still 2)' ($r.status -eq 200 -and $mine.member_count -eq 2) ("status $($r.status), count: $($mine.member_count)")

# 4. outsider (M) gets 403 on every room endpoint
$probes = @(
  @{ m = 'Get';    p = "/api/rooms/$rid/tasks";   n = 'GET tasks';    b = $null },
  @{ m = 'Post';   p = "/api/rooms/$rid/tasks";   n = 'POST tasks';   b = @{ title = 'nope' } },
  @{ m = 'Patch';  p = "/api/rooms/$rid/tasks/1"; n = 'PATCH task';   b = $null },
  @{ m = 'Delete'; p = "/api/rooms/$rid/tasks/1"; n = 'DELETE task';  b = $null },
  @{ m = 'Post';   p = "/api/rooms/$rid/attach";  n = 'POST attach';  b = $null },
  @{ m = 'Delete'; p = "/api/rooms/$rid/members"; n = 'DELETE members'; b = $null }
)
foreach ($probe in $probes) {
  $r = Api $probe.m $probe.p $tm $probe.b
  Check ('outsider ' + $probe.n + ' -> 403') ($r.status -eq 403) ("status $($r.status), error: $($r.data.error)")
}

# 5. invalid ids -> 400
$r = Api 'Get' '/api/rooms/abc/tasks' $ta $null
Check 'GET tasks with non-numeric room id -> 400' ($r.status -eq 400) ("status $($r.status)")
$r = Api 'Get' '/api/rooms/0/tasks' $ta $null
Check 'GET tasks with room id 0 -> 400' ($r.status -eq 400) ("status $($r.status)")

# 6. shared task lifecycle for real members
$rt = Api 'Post' "/api/rooms/$rid/tasks" $ta @{ title = 'Attack shared task' }
$tid = $rt.data.task.id
Check 'member adds room task (201)' ($rt.status -eq 201) ("status $($rt.status)")
$r = Api 'Patch' "/api/rooms/$rid/tasks/$tid" $tb $null
Check 'other member toggles task (200, DONE)' ($r.status -eq 200 -and $r.data.task.status -eq 'DONE') ("status $($r.status)")
$r = Api 'Delete' "/api/rooms/$rid/tasks/xyz" $ta $null
Check 'DELETE task with non-numeric id -> 400' ($r.status -eq 400) ("status $($r.status)")

# 7. room scoping: task of room 1 unreachable via room 2 (A is member of both)
$r = Api 'Patch' "/api/rooms/$rid2/tasks/$tid" $ta $null
Check 'cross-room task toggle -> 404 Task not found' ($r.status -eq 404 -and $r.data.error -match 'Task not found') ("status $($r.status), error: $($r.data.error)")

# 8. personal task list never contains room tasks
$pt = Api 'Get' '/api/tasks' $ta $null
$leak = $pt.data.tasks | Where-Object { $_.id -eq $tid }
Check 'personal list free of room tasks' ($pt.status -eq 200 -and $null -eq $leak) ("leaked: $($leak.title)")

# 9. attach without an active session
$r = Api 'Post' "/api/rooms/$rid/attach" $ta $null
Check 'attach with no active session -> 404' ($r.status -eq 404) ("status $($r.status), error: $($r.data.error)")

# 10. leave semantics with members remaining: no purge
$r = Api 'Delete' "/api/rooms/$rid/members" $tb $null
Check 'B leaves (left=true, room_deleted=false)' ($r.status -eq 200 -and $r.data.left -eq $true -and $r.data.room_deleted -eq $false) ("status $($r.status), deleted: $($r.data.room_deleted)")
$r = Api 'Delete' "/api/rooms/$rid/members" $tb $null
Check 'B leaving twice -> 403 (no longer member)' ($r.status -eq 403) ("status $($r.status)")

# 11. last member out -> purge; the code dies with the room
$r = Api 'Delete' "/api/rooms/$rid/members" $ta $null
Check 'A (last member) leaves -> room_deleted=true' ($r.status -eq 200 -and $r.data.room_deleted -eq $true) ("status $($r.status), deleted: $($r.data.room_deleted)")
$r = Api 'Post' '/api/rooms/join' $tb @{ code = $code }
Check 'purged code no longer joins -> 404' ($r.status -eq 404) ("status $($r.status)")

# 12. cleanup: purge Attack Room 2 too (leaves zero debris)
Api 'Delete' "/api/rooms/$rid2/members" $ta $null | Out-Null
$r = Api 'Post' '/api/rooms/join' $tb @{ code = $code2 }
Check 'cleanup: Attack Room 2 purged (code dead) -> 404' ($r.status -eq 404) ("status $($r.status)")

$total = $script:pass + $script:fail
Write-Host ("--- $($script:pass)/$total checks passed ---")
if ($script:fail -gt 0) { exit 1 } else { exit 0 }