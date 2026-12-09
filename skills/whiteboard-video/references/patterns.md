# Scene patterns

Five layouts that passed `whiteboard check` (0.2.0) and were reviewed on a contact sheet.
Copy one, then change the words, positions and narration. Every pattern ends with a wide
shot, so its last frame shows the whole board, and whiteboard holds that frame for 2.5 s.

1. Checklist: items, then ticks after one colour change, with captions
2. Comparison: two columns and a divider
3. Cycle: four steps in a loop
4. Map with pins and a route (Indonesia)
5. Map tour: zoom from the whole map into each place and back out

## 1. Checklist

The items are written first in black, then one `pen` change switches to green for all the
ticks, so the hand swaps markers once instead of three times. Rows are 160 px apart, which
leaves room for the red `circle` at the end. With captions on, the camera keeps the bottom of
the frame free for the subtitles.

```json
{
  "narration": {"captions": true},
  "actions": [
    {"type": "write", "id": "title", "text": "Before you deploy", "x": 0, "y": -280, "size": 100, "color": "blue", "say": "Three things to check before you deploy."},
    {"type": "underline", "target": "title"},
    {"type": "pen", "color": "black"},
    {"type": "write", "id": "i1", "text": "Tests pass", "x": -380, "y": -110, "size": 56, "align": "left", "say": "The tests pass."},
    {"type": "write", "id": "i2", "text": "Migrations reviewed", "x": -380, "y": 50, "size": 56, "align": "left", "say": "Someone reviewed the migrations."},
    {"type": "write", "id": "i3", "text": "Rollback plan", "x": -380, "y": 210, "size": 56, "align": "left", "say": "And you know how to roll back."},
    {"type": "pen", "color": "green"},
    {"type": "check", "target": "i1", "size": 60, "say": "Tick them off one by one."},
    {"type": "check", "target": "i2", "size": 60},
    {"type": "check", "target": "i3", "size": 60},
    {"type": "circle", "target": "i3", "color": "red", "say": "The rollback plan is the one teams skip."},
    {"type": "camera", "focus": "all", "dur": 1.5}
  ]
}
```

## 2. Comparison

Two titles, a divider, then the points of each side. The columns sit at x = ±460 with titles
at size 70: at size 80, "Microservices" nearly touched the divider. `annotate` places its
label below on its own, and `point` taps the left title before the closing shot.

```json
{
  "actions": [
    {"type": "write", "id": "left", "text": "Monolith", "x": -460, "y": -260, "size": 70, "color": "blue"},
    {"type": "write", "id": "right", "text": "Microservices", "x": 460, "y": -260, "size": 70, "color": "blue"},
    {"type": "line", "from": [0, -330], "to": [0, 250], "color": "black"},
    {"type": "write", "id": "l1", "text": "one deploy", "x": -460, "y": -80, "size": 50},
    {"type": "write", "id": "l2", "text": "simple to start", "x": -460, "y": 40, "size": 50},
    {"type": "write", "id": "r1", "text": "deploy parts alone", "x": 460, "y": -80, "size": 50},
    {"type": "write", "id": "r2", "text": "more moving parts", "x": 460, "y": 40, "size": 50},
    {"type": "annotate", "target": "r2", "text": "ops cost", "side": "bottom", "color": "red"},
    {"type": "point", "target": "left"},
    {"type": "camera", "focus": "all", "dur": 1.5}
  ]
}
```

## 3. Cycle

Four labels on the compass points and four arrows with the same `curve`, so they read as one
loop. Arrow ends given as ids attach to the edge of that text, so the arrows never run into
the words. The red word in the middle is written last.

```json
{
  "actions": [
    {"type": "write", "id": "plan", "text": "Plan", "x": 0, "y": -270, "size": 70, "color": "blue"},
    {"type": "write", "id": "build", "text": "Build", "x": 480, "y": 0, "size": 70, "color": "blue"},
    {"type": "write", "id": "measure", "text": "Measure", "x": 0, "y": 270, "size": 70, "color": "blue"},
    {"type": "write", "id": "learn", "text": "Learn", "x": -480, "y": 0, "size": 70, "color": "blue"},
    {"type": "pen", "color": "black"},
    {"type": "arrow", "from": "plan", "to": "build", "curve": -0.3},
    {"type": "arrow", "from": "build", "to": "measure", "curve": -0.3},
    {"type": "arrow", "from": "measure", "to": "learn", "curve": -0.3},
    {"type": "arrow", "from": "learn", "to": "plan", "curve": -0.3},
    {"type": "write", "id": "loop", "text": "repeat", "x": 0, "y": 0, "size": 50, "color": "red"},
    {"type": "camera", "focus": "all", "dur": 1.5}
  ]
}
```

## 4. Map with pins and a route

Start from the built-in map: `whiteboard example peta > scene.json`. Keep its `shapes`
(`indonesia` and `pin`) and its first two actions (the title and the outline, drawn with
`"x": 0, "y": 40` and `"backdrop": true`), then replace the remaining actions with your own. The outline holds the 17 biggest islands,
Bali included; Lombok and smaller islands are left out, so a pin there lands in the sea.

For that outline, a place at longitude `lon` and latitude `lat` (south is negative) sits at:

```
x = (lon - 118.09) * 32.77
y = 40 - (lat + 2.50) * 32.80
```

For example, Jakarta (106.85, -6.21) is at (-368, 162) and Makassar (119.42, -5.14) at
(44, 127). The tip of the `pin` shape is its (0, 0), so a pin's `x, y` is the place itself.
This scene draws Medan (98.67, 3.59) at (-636, -160) and Surabaya (112.75, -7.25) at
(-175, 196). Medan's label goes to the left, because on its own it chose the top and nearly
touched the title.

```json
    {"type": "pen", "color": "red"},
    {"type": "path", "id": "medan", "shape": "pin", "x": -636, "y": -160},
    {"type": "annotate", "target": "medan", "text": "Medan", "size": 40, "side": "left"},
    {"type": "path", "id": "sby", "shape": "pin", "x": -175, "y": 196},
    {"type": "annotate", "target": "sby", "text": "Surabaya", "size": 40},
    {"type": "arrow", "from": "medan", "to": "sby", "curve": 0.3, "color": "blue"},
    {"type": "camera", "focus": "all", "dur": 1.8}
```

For a GeoJSON file you place yourself with `"x": x0, "y": y0, "w": w`, the same projection
applies, using the bounding box of the pieces that end up drawn:

```
s = w / ((lonMax - lonMin) * cos(latMid))
x = x0 + (lon - lonMid) * cos(latMid) * s
y = y0 - (lat - latMid) * s
```

Put one pin at a place you know and check it with `whiteboard still` before adding the rest.

## 5. Map tour

A story that travels across a map. Work from the whole to the parts: the viewer sees the whole
country before any region, and each region before its points. Every stop has the same beats,
and the camera does most of the work by itself:

1. Zoom out: `{"type": "camera", "focus": "all"}`.
2. Draw the pin at the next place, and the route line from the last one, with
   `"camera": "hold"`, so they appear in the wide shot.
3. Write a heading and the points, one `write` per point so each carries its own say line. The
   camera zooms in on the heading by itself and keeps the pin in the shot when it is close. Put
   the notes in the sea or on empty board next to the place: notes placed far away leave the map
   out of the frame while they are explained.

For a route the viewer should travel along, draw it while zoomed in with `"camera": "follow"`
and a `dur` of a few seconds instead: the camera pans with the pen from one place to the next.

This scene draws the built-in outline three times larger, which keeps the whole map inside the
camera's widest shot and leaves room for notes beside each place. With the outline at
`"x": 0, "y": 0, "scale": 3`, a place at longitude `lon` and latitude `lat` sits at:

```
x = (lon - 118.09) * 98.31
y = -(lat + 2.50) * 98.40
```

Start from `whiteboard example peta > scene.json`, keep its `shapes`, set
`"narration": {"captions": false}` (or true), and replace the actions with these:

```json
    {"type": "write", "id": "title", "text": "Indonesia, 1945", "x": 0, "y": -1250, "size": 180, "color": "blue", "say": "In 1945 the fight for independence ran across the whole archipelago."},
    {"type": "path", "id": "map", "shape": "indonesia", "x": 0, "y": 0, "scale": 3, "color": "green", "backdrop": true, "dur": 8},
    {"type": "camera", "focus": "all", "dur": 1.5},
    {"type": "pen", "color": "red"},
    {"type": "path", "id": "medan", "shape": "pin", "x": -1909, "y": -599, "scale": 1.6, "camera": "hold", "say": "It started in the north, in Medan."},
    {"type": "pen", "color": "black"},
    {"type": "write", "id": "mh", "text": "Medan, Oct 1945", "x": -1980, "y": -1130, "size": 46, "align": "left"},
    {"type": "underline", "target": "mh"},
    {"type": "write", "id": "mb0", "text": "- Allied troops land", "x": -1980, "y": -1030, "size": 34, "align": "left", "say": "Allied troops landed to disarm the Japanese."},
    {"type": "write", "id": "mb1", "text": "- youth groups resist", "x": -1980, "y": -955, "size": 34, "align": "left", "say": "Local youth groups answered with fighting in the streets."},
    {"type": "camera", "focus": "all", "dur": 1.8},
    {"type": "pen", "color": "red"},
    {"type": "path", "id": "jkt", "shape": "pin", "x": -1105, "y": 365, "scale": 1.6, "camera": "hold"},
    {"type": "arrow", "from": "medan", "to": "jkt", "curve": 0.2, "camera": "hold", "say": "From there the story moves south, to Jakarta."},
    {"type": "pen", "color": "black"},
    {"type": "write", "id": "jh", "text": "Jakarta, Aug 1945", "x": -1400, "y": 700, "size": 46, "align": "left"},
    {"type": "underline", "target": "jh"},
    {"type": "write", "id": "jb0", "text": "- 17 Aug: Proclamation", "x": -1400, "y": 800, "size": 34, "align": "left", "say": "On the seventeenth of August, Sukarno and Hatta read the Proclamation."},
    {"type": "write", "id": "jb1", "text": "- Republic declared", "x": -1400, "y": 875, "size": 34, "align": "left", "say": "The Republic of Indonesia was born."},
    {"type": "camera", "focus": "all", "dur": 2}
```

- If you add a close-up `camera` box, make it hold the whole pin. The tip is the pin's `(x, y)`
  and its head rises about 120 px above it at scale 1.6, so a box around the tip cuts it off.
- Pins at scale 1.6 stay visible in the wide shot; at scale 1 they shrink to a dot.
- Every note gets `text.small_in_final_shot`, because the video ends on the overview. That
  warning is expected here.
- At this size the outline takes about 25 seconds to draw at the hand's own speed; `"dur": 8`
  keeps it short. Or draw the islands as separate shapes, each with a say line.
- The built-in outline is coarse in close-up (Java has 26 points). For a tour that zooms into a
  single island, a Natural Earth 1:10m GeoJSON gives a smoother coast.
