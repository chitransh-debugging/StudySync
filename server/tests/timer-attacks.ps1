# StudySync - timer attack suite (Part 3).
# Every ERR line that matches the cheat-sheet is a WIN: the server refused.

$BASE = 'http://localhost:5000/api/timer'

# --- logins -------------------------------------------------------------
$r  = Invoke-RestMethod -Uri http://localhost:5000/api/auth/login -Method Post -ContentType 'application/json' -Body '{"email":"chitransh@test.com","password":"password123"}'
$h  = @{ Authorization = "Bearer $($r.token)" }
$r2 = Invoke-RestMethod -Uri http://localhost:5000/api/auth/login -Method Post -ContentType 'application/json' -Body '{"email":"rahul@test.com","password":"password123"}'
$h2 = @{ Authorization = "Bearer $($r2.token)" }

# --- the probe: fire, catch the red, print one clean line ----------------
function Probe($method, $path, $headers, $body) {
  $a = @{ Uri = "$BASE$path"; Method = $method; Headers = $headers; ContentType = 'application/json' }
  if ($body) { $a.Body = $body }
  try { "OK  $path -> " + (Invoke-RestMethod @a | ConvertTo-Json -Compress -Depth 5) }
  catch { "ERR $path -> " + $_.ErrorDetails.Message }
}

Write-Host '=== CLEANUP (OK or No-active-session - both fine) ==='
Probe Post '/end' $h
Probe Post '/end' $h2

Write-Host ''
Write-Host '=== BLOCK A: wrong move, wrong time ==='
Probe Post '/start' $null                       # A0  no login badge
Probe Post '/resume' $h                         # A1  resume while OFFLINE
Probe Post '/end'    $h                         # A2  end while OFFLINE
Probe Post '/break'  $h '{"duration":5}'        # A3  break while OFFLINE
Probe Post '/start'  $h                         # A4  the one legal start
Probe Post '/start'  $h                         # A5  DOUBLE-START
Probe Post '/resume' $h                         # A6  resume while STUDYING
Probe Post '/break'  $h '{"duration":45}'       # A7  over the 30 max
Probe Post '/break'  $h '{"duration":7}'        # A8  off-menu number
Probe Post '/break'  $h '{"duration":-5}'       # A9  negative
Probe Post '/break'  $h '{"duration":"banana"}' # A10 not a number
Probe Post '/break'  $h '{}'                    # A11 duration missing
Probe Post '/break'  $h '{"duration":30}'       # A12 boundary: 30 IS legal
Probe Post '/resume' $h                         # A13 skip the whole 30-min break
Probe Post '/end'    $h                         # A14 clean exit

Write-Host ''
Write-Host '=== BLOCK B: two users, one planet ==='
Probe Post '/start'   $h                        # B1 Chitransh starts
Probe Post '/start'   $h2                       # B2 Rahul starts TOO
Probe Get  '/current' $h                        # B3 Chitransh sees only himself
Probe Get  '/current' $h2                       # B4 Rahul sees only himself
Probe Post '/break'   $h2 '{"duration":5}'      # B5 Rahul on break
Probe Get  '/current' $h                        # B6 Chitransh unaffected
Probe Post '/resume'  $h2                       # B7 Rahul skips his break
Probe Post '/end'     $h                        # B8 his total
Probe Post '/end'     $h2                       # B9 Rahul's total

Write-Host ''
Write-Host '=== BLOCK C: the refresh storm ==='
Probe Post '/start' $h | Out-Null
Start-Sleep -Seconds 15
Probe Get '/current' $h                         # expect ~15s
Start-Sleep -Seconds 15
Probe Get '/current' $h                         # expect ~30s, never reset
1..5 | ForEach-Object { Probe Get '/current' $h }  # 5 rapid polls: all consistent
Probe Post '/end' $h                            # expect total ~30s
Write-Host ''
Write-Host '=== done - compare against the cheat-sheet ==='