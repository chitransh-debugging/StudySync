# StudySync

Study productivity platform — solo & collaborative study rooms with real-time presence.

## Run it
- Server: `cd server` → `npm run dev` → http://localhost:5000
- Client: `cd client` → `npm run dev` → http://localhost:5173

## Phase 0 spike (proven)
- Two browser windows join demo-room and see each other's status live
- Timers are computed from server timestamps — F5 mid-study continues the timer
- Break countdowns tick down live and survive refresh
- Closing a tab shows Offline; rejoining restores state