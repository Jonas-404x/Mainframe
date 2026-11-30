# Lino, the Mainframe mascot (short design)

## Intent
A small pixel penguin (own character, inspired by the classic Linux penguin) that sits on the
overview page and shows at a glance how the server is doing. It should feel premium, not cheap:
detailed hand-tuned pixel art, several distinct animations per mood, a reaction when clicked.

## Decided with Jonas (preview v5)
- Look: chunky pixel penguin, 120×80 canvas drawn at 4× with `image-rendering: pixelated`,
  black outline, big white oval eyes, wide orange beak, shaded belly, big orange feet.
- Can sit (wide body, feet forward) and stand; switching tweens smoothly.
- No red cheeks.
- Moods and animations:
  - froh: sits contentedly, sits and grins, stands and grins, waves, hops, bobs to music
  - gestresst: sits exhausted (tongue out), "doesn't know what to do" (scribble over head),
    sweats, fans himself
  - traurig: hangs his head, cries, rain cloud
  - sauer: tears his feathers (anger zigzags), boils with rage (red tint, steam), throws himself
    on the floor (animated fall, flailing, gets up)
  - click: jumps happily with hearts
- Speech bubble with the overview's typing animation (orange underscore cursor, delete/retype).

## My calls
- Mood comes from the existing status report: ok → froh, warn → gestresst, one problem →
  traurig, several problems or a crash-looping app → sauer, status unreachable → traurig.
- Bubble text: the AI headline (`aiSummary`, marked ✦) when the AI wrote one, otherwise the
  status summary when something is wrong, otherwise a few fixed friendly lines.
- Placement: on the overview page, under the values. More places can follow later.
- Off switch: Settings → Darstellung → "Lino zeigen" (`prefs.mascot`, default on).
- Reduced motion: Lino shows one still frame and does not animate.
- Rendering is a small pure module (shapes rasterised per pixel), animations are data
  (lists of keyframes), so new moves are cheap to add later.

## Non-goals
- No server changes besides the new preference.
- No AI calls just for Lino.
