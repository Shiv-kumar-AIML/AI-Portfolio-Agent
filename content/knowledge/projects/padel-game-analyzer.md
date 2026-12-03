---
title: Padel Game Analyzer: Architecture and Interview Guide
project: padel-game-analyzer
---

# Padel Game Analyzer: Architecture and Interview Guide

A computer-vision proof of concept (POC) I built at Mind Roots for LoopCourt, Mind Roots' in-house IoT sports
product (court cameras and smart hardware that capture, deliver and share game highlights). The POC answers one
question: can ordinary padel match video be turned into per-player statistics automatically?

**Status:** a proof of concept for Mind Roots. It is not part of the shipped LoopCourt product.

**Sources:** the public repo
[Paddle_Game_Analysis-yolo-models-](https://github.com/Shiv-kumar-AIML/Paddle_Game_Analysis-yolo-models-)
(code, README, configuration and sample output), published in March 2026. Every threshold below is the value in
`config.py`.

---

## 1. Pitch

**30 seconds.** I trained two YOLO models, one for padel players and one for the ball, and built a pipeline
around them. It gives the four players stable IDs P1 to P4 through Hungarian matching, so IDs never swap,
follows the ball, detects who hit each shot from sudden jumps in ball speed, and turns a match into court-zone
heatmaps, a 0 to 100 score per player and a dashboard. It was a POC for LoopCourt at Mind Roots.

**2 minutes.** Padel is hard for vision: four players crowd a small glass court, they cross each other all the
time, the glass reflects them, and the ball is tiny and fast. Off-the-shelf models miss the ball and also detect
spectators, and generic trackers swap player IDs when players cross. So I trained my own YOLO models for players
and for the ball, and tracked them with ByteTrack and a padel-specific ID lock: exactly four slots, matched frame
to frame with the Hungarian algorithm on distance, and kept open for 20 frames when a player leaves the view so
they get the same ID back. On top of the tracks sit a hit detector (a velocity spike in the ball's motion, given
to the nearest player), a court-zone analyzer (six zones from a calibrated court) and a performance scorer. The
run writes JSON and TXT reports, a coverage heatmap and a matplotlib dashboard. On the sample match it detected 72
hits.

---

## 2. Project in numbers

| What | Value |
|---|---|
| YOLO models trained | 2 (players, ball) |
| Players with stable IDs | 4 (P1 to P4), via Hungarian matching |
| Court zones | 6 (left / right × front / mid / back) |
| Calibrated court points | 28 (floor, net, service lines, centre line, back and side walls) |
| Ball hits detected in the sample match | 72 (P1 26, P2 24, P3 11, P4 11) |
| Performance scores in the sample | P2 81.7, P1 81.5, P3 71.1, P4 71.1 |
| Court presence in the sample | 95.7% to 98.0% per player |
| Python code | about 2,000 lines in 12 files |

Distances in the sample (58.5 m to 106.9 m per player) are **approx.**: see section 9.

---

## 3. Tech stack

- **Detection:** two custom-trained YOLOv8 models (Ultralytics, PyTorch), 640 px input, CPU or GPU
  (`--device cpu` or `--device 0`).
- **Tracking:** ByteTrack; in the published code, a custom `StablePlayerTracker` locks the four player IDs with
  the Hungarian algorithm (SciPy `linear_sum_assignment`).
- **Video and overlays:** OpenCV.
- **Analytics and reports:** NumPy, matplotlib, JSON and TXT.
- **Packaging:** `pyproject.toml` with a `padel-analyze` command; Ruff and Black for style.

---

## 4. Architecture

```
video (OpenCV, frame by frame)
  ├─ player YOLO → detections ─→ StablePlayerTracker ─→ P1..P4 boxes ─┬─→ ZoneAnalyzer ─┐
  └─ ball YOLO ──→ detections ─→ BallTracker ─→ ball position + trail ─┴─→ BallHitDetector ─┤
                                                                                             ↓
                     save_results: coverage JSON + hit JSON → PlayerPerformanceCalculator
                                   → TXT reports, heatmap PNG, dashboard PNG
```

### Repository layout

| File | Role |
|---|---|
| `run_analysis.py` | Entry point: loads the models, runs the per-frame loop, draws the live window, saves results |
| `config.py` | Every path, threshold and colour, and the command-line options |
| `trackers/player_tracker.py` | `StablePlayerTracker`: P1 to P4 with Hungarian matching, speed and distance |
| `trackers/ball_tracker.py` | `BallTracker`: ball position, 30-point trail, velocity and direction |
| `trackers/hit_detector.py` | `BallHitDetector`: velocity-spike hits, attribution, cooldown, hit log |
| `analyzers/zone_analyzer.py` | `ZoneAnalyzer`: six court zones, pixels-per-metre scale |
| `analyzers/performance.py` | `PlayerPerformanceCalculator`: the weighted 0 to 100 score |
| `reporters/text_report.py` | Coverage and performance TXT reports |
| `reporters/dashboard.py` | The coverage heatmap and the performance dashboard (matplotlib) |
| `data/court_full_boundaries.json` | The court calibration: 28 named pixel points for this camera view |

The two `.pt` model files are not in git (`models/` is ignored because the weights are large). The repo includes
two sample match videos.

### The per-frame loop (`process_video`)

For every frame:

1. **Detect:** run the player model and the ball model on the frame.
2. **Track:** update the player tracker (returns P1 to P4) and the ball tracker.
3. **Hits:** pass the tracked players and the ball position to the hit detector.
4. **Zones:** for each tracked player, count a frame of presence and record the zone of the box centre.
5. **Display (with `--live`):** draw boxes, IDs, the ball trail and the hit counter; Q quits, P pauses, S saves the
   frame.

A progress bar prints players found, ball found, hits so far and processing FPS.

---

## 5. Detection: the two YOLO models

| Setting | Players | Ball |
|---|---|---|
| Confidence threshold | 0.15 | 0.15 |
| IoU (non-max suppression) | 0.5 | 0.5 |
| Max detections | 20 | 20 |
| Input size | 640 px | 640 px |

- The ball threshold is low on purpose: the ball is small and motion-blurred, so a missed ball costs more than an
  extra candidate, which the tracker filters.
- Each detection becomes a box, a confidence and a centre `(cx, cy)`.
- Player detections are sorted by confidence and only the top 10 go to the tracker.

---

## 6. Stable P1 to P4 detection via Hungarian matching

This is `StablePlayerTracker`, the part that keeps the same player on the same ID for the whole match.

**First frame.** Detections are sorted top to bottom, then left to right (by `cy`, then `cx`), and the first four
get IDs 1 to 4. Nothing is shown yet.

**Every next frame:**

1. Build a cost matrix: the distance in pixels from every new detection to every tracked player's last centre.
2. Solve it with the **Hungarian algorithm** (`scipy.optimize.linear_sum_assignment`): the one-to-one matching
   with the lowest total distance. Unlike greedy nearest-neighbour matching, two players who cross cannot both
   grab the same detection.
3. Reject any pair farther apart than **180 px**, which is too far to be the same player in one frame.
4. A matched player gets the new centre and box, and its movement is recorded as speed.
5. A detection that matched nobody takes a **free slot** among IDs 1 to 4 only; there is never a fifth ID.
6. A player who matched nothing counts a missing frame, and the slot is freed only after **20** missing frames.
   A player who goes out of view and comes back within that time keeps the same ID.
7. A player is shown only after being tracked for **3 frames** (`min_age`), which removes one-frame false
   detections such as spectators or reflections in the glass.
8. If more than four players qualify, the four with the highest confidence are kept. If every player is lost, the
   tracker starts again from the first-frame rule.

**Speed and distance.** Speeds are pixels per frame. The average drops the fastest 5% and the maximum drops the
top 1%, so a single tracking jump does not inflate them. Distance is the sum of movements, converted to metres
with the court scale.

---

## 7. Ball tracking

`BallTracker` keeps the ball's position and a trail:

- Each frame it takes the **highest-confidence** ball detection.
- If the new position is more than 450 px (three times the 150 px match distance) from the last one, it is
  treated as a jump to a false detection and the trail is cleared, so the drawn trajectory never links two
  unrelated points.
- The trail holds the last **30** positions for drawing.
- After **15** frames without a detection, the ball counts as lost.
- It also gives the current speed (pixels per frame), the direction, and the average confidence.

---

## 8. Hit detection: how ball hits are detected and attributed

`BallHitDetector` decides when the ball was hit and by whom:

1. It keeps the last 5 ball positions.
2. From the last three it computes two speeds: before (`vel_mid`) and now (`vel_new`).
3. A **hit** is a velocity spike: `vel_new − vel_mid > 30` px/frame **and** `vel_new > 5` px/frame. A racket
   contact changes the ball's speed far more sharply than flight does.
4. The hit location is where the ball was just before the spike.
5. The hit goes to the nearest player whose **bottom-centre** of the box (near the feet and racket) is within
   **150 px** of that point. No player that close means no hit.
6. That player then has a **30-frame cooldown**, so one swing is not counted twice.
7. Each hit is logged with player, frame, time in seconds and ball speed, and saved as JSON and TXT.

Direction-change weights exist in `config.py` for a future version; the current detector uses the velocity spike
only.

---

## 9. Court zones and the metre scale

**Calibration.** `court_full_boundaries.json` holds 28 hand-marked pixel points for this camera view: the floor
corners, the net, the service lines, the centre line, and the back and side walls.

**Zones.** For each tracked player, the box centre is placed in one of six zones:

- **side:** left or right of the centre line (the middle of the net's two ends);
- **depth:** front (above the top service line), mid (between the service lines) or back (below the bottom
  service line);
- positions outside the floor are not counted.

The time in each zone, as a percentage of the player's frames, is the heatmap.

**Metre scale.** Pixels per metre = the floor's width in pixels ÷ 10 m (a padel court is 10 m wide). That one scale
ignores perspective (the far end of the court looks smaller), so distances and speeds in metres are
approximations. A homography from the four floor corners would fix it.

---

## 10. Performance score (0 to 100)

`PlayerPerformanceCalculator` reads the coverage and hit JSON files the run just wrote, then scores each player:

| Part | Weight | Score |
|---|---|---|
| Court presence | 30% | presence % × 1.2, capped at 100 |
| Share of hits | 30% | share of all hits × 4 (a 25% share scores 100) |
| Movement speed | 20% | average px/frame × 3, capped at 100 |
| Distance covered | 20% | 50 m or more scores 100 |

It also reports time on court, hit share, speeds in m/s, distance in km and each player's main zone.

The heatmap's title shows a different, quicker score
(`presence × 1.2 + max speed × 2 + distance/100 + hits × 5`, capped at 100). It reaches the cap for every
player, which is why the sample heatmap shows "Perf: 100" for all four. The weighted score above is the real one
(81.7, 81.5, 71.1, 71.1 in the sample).

---

## 11. Outputs

| File | Contents |
|---|---|
| `ball_hit_statistics.json` / `.txt` | Hits per player and the full hit log |
| `court_coverage_stats.json` / `court_coverage_report.txt` | Presence, distance, speed and zone % per player |
| `player_performance_metrics.json` / `PLAYER_PERFORMANCE_REPORT.txt` | The weighted scores and rankings |
| `COURT_COVERAGE_HEATMAP.png` | A 2×2 grid, one six-zone heatmap per player |
| `PLAYER_PERFORMANCE_DASHBOARD.png` | Score, hits, presence, distance and speed charts, plus a rankings table |

Each player has one colour everywhere: P1 green, P2 red, P3 blue, P4 yellow.

---

## 12. How to run it

```bash
python run_analysis.py --video videos/padel_match.mp4 --device cpu --live   # live window
python run_analysis.py --video videos/padel_match.mp4 --device 0            # GPU, no window
```

Options: `--player-model`, `--ball-model`, `--court-bounds`, `--output`.

---

## 13. Problems and solutions

| Problem | Solution |
|---|---|
| Generic models miss the small, fast ball and detect spectators | Trained my own player and ball YOLO models |
| Player IDs swap when players cross | Four fixed slots and Hungarian matching with a 180 px limit |
| Players leave the view and come back as new people | A slot stays open for 20 missing frames |
| One-frame false detections (spectators, glass reflections) | A player is shown only after 3 tracked frames |
| A false ball detection draws a long line across the court | A jump over 450 px clears the trail |
| One swing counted as several hits | A 30-frame cooldown per player |
| Zones depend on the camera | The court is calibrated once per camera view in a JSON file |

---

## 14. Limitations and next steps

- **Perspective:** one pixel-to-metre scale; a homography from the calibrated corners would give true metres and
  speeds.
- **Calibration:** done by hand for each camera view.
- **Hit attribution:** by distance only; pose or racket detection would be more reliable when players stand close.
- **Ball:** the highest-confidence detection wins; a motion model (for example a Kalman filter) would bridge missed
  frames and reject outliers better.
- **Input:** recorded video only; a LoopCourt version would read the court cameras' stream.

---

## 15. Interview questions

**Why train your own YOLO models?** Pretrained COCO models detect people but not a padel ball reliably, and they
also pick up spectators and players' reflections in the glass. Models trained on padel footage find the right
players and the small ball much better.

**How do you keep P1 to P4 stable?** Padel always has four players, so the tracker has exactly four slots. Every
frame, detections are matched to slots with the Hungarian algorithm on distance, pairs over 180 px are rejected,
a player who leaves the view keeps the slot for 20 frames, and a new detection can only take a free slot, never a
fifth ID.

**What is the Hungarian algorithm, and why not nearest neighbour?** It solves the assignment problem: given a cost
for every pair (here the distance from each tracked player to each new detection), it finds the one-to-one
matching with the lowest total cost in polynomial time. Greedy nearest-neighbour can give two players the same
detection when they cross; the Hungarian matching cannot.

**Where does ByteTrack fit in?** ByteTrack keeps tracks alive through low-confidence detections, which matters when
fast players blur and overlap. The four-slot Hungarian ID lock adds padel's own rule: exactly four players, with
IDs that never swap. The published repo contains the Hungarian tracker.

**How do you detect a hit without a racket model?** A hit changes the ball's speed sharply. When the speed jumps by
more than 30 px/frame, the hit goes to the nearest player within 150 px, measured from the bottom of the player's
box, and a 30-frame cooldown stops double counting.

**How do you turn pixels into metres?** From the calibrated court: the floor's width in pixels over its real width
of 10 m. It ignores perspective, so I treat the metres as estimates; a homography is the fix.

**How is the performance score built?** A weighted mix: 30% court presence, 30% share of hits, 20% movement speed,
20% distance, each normalised to 0 to 100.

**How would you take this to production for LoopCourt?** Read the court cameras' stream, calibrate each court with a
homography, add a motion model for the ball and racket or pose detection for hits, run the models on a GPU, and
attach the stats to LoopCourt's highlights.
