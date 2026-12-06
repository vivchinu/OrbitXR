# Verification Report — LaunchWindow XR (Part 2: simulation engine)

- **Date:** 2026-12-06T13:27:43.074Z
- **Overall:** PASS (68/68)
- **Command:** `node verify.js` (production modules from `src/sim/index.js`, TLE `public/data/iss_fallback.tle`)

| # | Module | Check | Measured | Expected | Result |
|---|--------|-------|----------|----------|--------|
| 1 | SimClock | defaults (paused=false, speed=1) | false/1 | false/1 | ✅ PASS |
| 2 | SimClock | 1x tick accuracy (10 s real) | 10.000049 s | 10 ± 0.001 s | ✅ PASS |
| 3 | SimClock | 60x tick accuracy (10 s real) | 600 s | 600 ± 0.001 s | ✅ PASS |
| 4 | SimClock | 3600x tick accuracy (10 s real) | 36000 s | 36000 ± 0.001 s | ✅ PASS |
| 5 | SimClock | 86400x tick accuracy (10 s real) | 864000 s | 864000 ± 0.001 s | ✅ PASS |
| 6 | SimClock | pause freezes time | 0 | 0 ms | ✅ PASS |
| 7 | SimClock | togglePause resumes | false | false | ✅ PASS |
| 8 | SimClock | stepOrbit(+1) = +5520 s | 5520 | 5520 s | ✅ PASS |
| 9 | SimClock | stepOrbit(-1) returns | 0 | 0 s | ✅ PASS |
| 10 | SimClock | ISS_ORBIT_PERIOD_SEC (5560 s) vs TLE period | 5576.6 s (0.3%) | 5560 s within 1% | ✅ PASS |
| 11 | SimClock | adjustCalendar day+1 hour+3 (year rollover) | 2027-01-02T01:00:00.000Z | 2027-01-02T01:00:00.000Z | ✅ PASS |
| 12 | SimClock | adjustCalendar year+1 month-1 | 2027-12-02T01:00:00.000Z | 2027-12-02T01:00:00.000Z | ✅ PASS |
| 13 | SimClock | isLive cleared by setDate/setSpeed | false | false | ✅ PASS |
| 14 | SimClock | snapToLive | 2026-12-06T15:30:00.000Z 1x live=true | 2026-12-06T15:30:00.000Z 1x live=true | ✅ PASS |
| 15 | SimClock | now() returns Date | object | Date | ✅ PASS |
| 16 | SolarSystem | 8 planets + Moon present | 9 | 9 bodies | ✅ PASS |
| 17 | SolarSystem | Earth heliocentric distance | 0.98538 AU | 0.98–1.02 AU | ✅ PASS |
| 18 | SolarSystem | Mars heliocentric distance | 1.62837 AU | 1.38–1.67 AU | ✅ PASS |
| 19 | SolarSystem | Moon geocentric distance | 399236 km | 356000–407000 km | ✅ PASS |
| 20 | SolarSystem | log room scale strictly monotonic (0–40 AU) | true | strictly increasing, r(0)=0 | ✅ PASS |
| 21 | SolarSystem | log room scale invertible | 0 | < 1e-9 AU | ✅ PASS |
| 22 | SolarSystem | planet room radii ordered Mercury→Neptune | 0.159,0.207,0.238,0.290,0.421,0.486,0.569,0.619 | strictly increasing | ✅ PASS |
| 23 | SolarSystem | all planets within 0.70 m room radius | 0.6186 m | < 0.70 m | ✅ PASS |
| 24 | SolarSystem | Earth room radius ≈ 0.24 m | 0.2382 m | 0.24 ± 0.01 m | ✅ PASS |
| 25 | SolarSystem | orbit path samples | 32 | 32 per planet | ✅ PASS |
| 26 | SolarSystem | Sun direction = −Earth heliocentric | 0.00578° | < 0.05° (aberration) | ✅ PASS |
| 27 | SolarSystem | Sun direction ECI→Three mapping | x,z,-y | (x, z, −y) | ✅ PASS |
| 28 | EarthSystem | 5 README launch sites (exact coords) | kennedy,baikonur,sriharikota,tanegashima,kourou | kennedy,baikonur,sriharikota,tanegashima,kourou | ✅ PASS |
| 29 | EarthSystem | GMST advance over 24 solar hours | 360.98566° | 360.9856 ± 0.05° | ✅ PASS |
| 30 | EarthSystem | astronomy-engine sidereal vs satellite.gstime | 0.003363° | ≤ 0.01° | ✅ PASS |
| 31 | EarthSystem | ENU orthonormal, up = r̂ (5 sites) | 0 | < 1e-12 | ✅ PASS |
| 32 | EarthSystem | globe rotation.y = GMST reproduces ECI | 5.551115123125783e-17 m | < 1e-12 m | ✅ PASS |
| 33 | EarthSystem | ECEF↔ECI and ECI↔Three round-trips | 1.016845989170083e-12 km | < 1e-9 km | ✅ PASS |
| 34 | ISSTracker | parse iss_fallback.tle (satrec.error) | 0 | 0 | ✅ PASS |
| 35 | ISSTracker | TLE epoch = 2026-12-06T12:00Z | 2026-12-06T12:00:00.000Z | 2026-12-06T12:00:00.000Z | ✅ PASS |
| 36 | ISSTracker | altitude at epoch | 418.94 km | 380–440 km | ✅ PASS |
| 37 | ISSTracker | altitude over one orbit | 417.5–438 km | 380–440 km | ✅ PASS |
| 38 | ISSTracker | inclination from h = r × v | 51.6599° | 51.4–51.8° | ✅ PASS |
| 39 | ISSTracker | RAAN in [0, 360) | 210.3999° | [0, 360) | ✅ PASS |
| 40 | ISSTracker | position lies in plane (r̂·n̂) | 0 | < 1e-12 | ✅ PASS |
| 41 | ISSTracker | speed ~7.66 km/s | 7.6611 km/s | 7.5–7.8 km/s | ✅ PASS |
| 42 | ISSTracker | isApprox false near epoch (+1 h) | false | false | ✅ PASS |
| 43 | ISSTracker | isApprox true at +30 days | true "Predicted (approx.)" | true "Predicted (approx.)" | ✅ PASS |
| 44 | ISSTracker | orbit ring 129 pts in plane | 129 pts, 1.9511771925659478e-16 | 129, < 1e-9 | ✅ PASS |
| 45 | ISSTracker | ground track: 97 pts, \|lat\| ≤ inclination | 97 pts, max\|lat\| 51.796° | 97, 50° < max ≤ i + 0.3° | ✅ PASS |
| 46 | ISSTracker | ground track on globe surface | 0.2008 m | 0.2008 m | ✅ PASS |
| 47 | ISSTracker | load(): CelesTrak offline → bundled fallback | fallback | fallback | ✅ PASS |
| 48 | ISSTracker | load(): live → 6 h cache → refresh | celestrak/cache/celestrak | celestrak/cache/celestrak | ✅ PASS |
| 49 | LaunchPhysics | site on plane \|r̂·ĥ\| (240 launches, 5 sites) | 0 | < 1e-6 | ✅ PASS |
| 50 | LaunchPhysics | cos i = cos lat · sin az | 0 | < 1e-5 | ✅ PASS |
| 51 | LaunchPhysics | energy01 → altitude 150–600 km (clamped) | 150/375/600/150/600 | 150/375/600/150/600 | ✅ PASS |
| 52 | LaunchPhysics | ideal NE/SE azimuths match ISS inclination | 0 | < 1e-9° | ✅ PASS |
| 53 | LaunchPhysics | all 5 README sites can reach ISS | 5 | 5 | ✅ PASS |
| 54 | LaunchPhysics | Kennedy ascending azimuth | 44.939° | ≈ 44.9° | ✅ PASS |
| 55 | LaunchPhysics | ascent/ring point sets | 49/129/5522.9 s | 49/129/>5000 s | ✅ PASS |
| 56 | MissionEvaluator | window solver converges (3 windows) | 0.00022412384799963547° | \|ΔΩ\| < 0.01° | ✅ PASS |
| 57 | MissionEvaluator | SUCCESS: green Kennedy window passes all 5 checks | 2026-12-04T16:47:58.804Z ascending az=44.95° Δi=0° ΔΩ=0.0002° phase=13.9° dock=102 min | 5/5 pass | ✅ PASS |
| 58 | MissionEvaluator | getWindowAlignment GREEN at window | GREEN ascending next=0 | GREEN ascending next=0 | ✅ PASS |
| 59 | MissionEvaluator | minutesToNextWindow predicts window (T−60 min) | 59.82 min (RED) | 60 ± 1.5 min | ✅ PASS |
| 60 | MissionEvaluator | Wrong inclination (az +15°) → Inclination match | inclination: "Wrong orbital tilt. Adjust your aim." Δi=-11.13° | "Wrong orbital tilt. Adjust your aim." | ✅ PASS |
| 61 | MissionEvaluator | Missed window (+3 h) → Plane match (timing) | plane: "You missed the launch window. The ISS plane wasn't overhead." ΔΩ=45.76° | "You missed the launch window. The ISS plane wasn't overhead." | ✅ PASS |
| 62 | MissionEvaluator | getWindowAlignment not GREEN at +3 h | RED next=327.4 min | AMBER\|RED, next > 0 | ✅ PASS |
| 63 | MissionEvaluator | Too low (220 km) → Altitude | altitude: "Too low for rendezvous." | "Too low for rendezvous." | ✅ PASS |
| 64 | MissionEvaluator | Too high (550 km) → Altitude | altitude: "Too high for rendezvous." | "Too high for rendezvous." | ✅ PASS |
| 65 | MissionEvaluator | 65°N site → Reachable | reachable: "This site can't reach the ISS orbit directly." | "This site can't reach the ISS orbit directly." | ✅ PASS |
| 66 | MissionEvaluator | getWindowAlignment unreachable at 65°N | false RED | false RED | ✅ PASS |
| 67 | MissionEvaluator | Unfavorable phasing → Phasing | 2026-12-03T17:11:14.020Z phase=282.5° (20.4 orbits): "The ISS was too far ahead. Try a few minutes later." | "The ISS was too far ahead. Try a few minutes later." | ✅ PASS |
| 68 | Boundary | no three/DOM in src/sim + src/utils | clean | clean | ✅ PASS |
