"""Which part of the video the clips come from. Shared by the laptop worker and the cloud worker, so the
laptop and the phone behave the same.

  options["mode"]   ai      the AI looks at the whole video (default)
                    range   the AI only looks inside options["range"] = [start, end]
                    manual  no AI picking: options["clip"] is the part the user trimmed on the phone
                            {start, end, hook, layout, crop_x, crop_y, crop_zoom}"""
import bisect

from core import project

MIN_LEN, MAX_LEN = 3.0, 180.0                  # a clip you trim yourself (Shorts can be up to 3 minutes)
LAYOUTS = {"fit", "fit_big", "center", "fit_black", "auto", "split_two", "split_wide"}


def time_range(opts, duration=0):
    """(start, end) the AI may use, or None for the whole video."""
    rng = opts.get("range") if opts.get("mode") == "range" else None
    if not rng:
        return None
    a, b = max(0.0, float(rng[0])), float(rng[1])
    if duration:
        b = min(b, float(duration))
    if b - a < 10:
        raise RuntimeError(f"The time range {project.fmt_time(a)}–{project.fmt_time(b)} is too short "
                           "(or past the end of the video).")
    return a, b


def restrict(tr, heatmap, rng):
    """The transcript and "most replayed" graph, only between rng's start and end."""
    if not rng:
        return tr, heatmap
    a, b = rng
    part = {**tr, "words": [w for w in tr.get("words") or [] if a <= float(w["s"]) and float(w["e"]) <= b],
            "segments": [s for s in tr.get("segments") or [] if a <= float(s["s"]) and float(s["e"]) <= b]}
    if not part["words"]:
        raise RuntimeError("Nobody speaks in that time range, so the AI has nothing to pick from.")
    return part, [h for h in heatmap or [] if a <= float(h["start_time"]) and float(h["end_time"]) <= b]


def inside(clips, rng):
    """Padding may reach just outside the range: drop clips that really are."""
    if not rng:
        return clips
    return [c for c in clips if float(c["start"]) >= rng[0] - 3 and float(c["end"]) <= rng[1] + 3]


def _snap(words, a, b, reach=0.7):
    """Move the cut points onto word edges so no word is cut in half."""
    words = [w for w in words if "s" in w and "e" in w]
    if not words:
        return a, b
    starts = [float(w["s"]) for w in words]
    i, j = bisect.bisect_left(starts, a), bisect.bisect_left(starts, b)
    s = min((starts[k] for k in (i - 1, i) if 0 <= k < len(words)), key=lambda t: abs(t - a), default=a)
    e = min((float(words[k]["e"]) for k in (j - 2, j - 1, j) if 0 <= k < len(words)),
            key=lambda t: abs(t - b), default=b)
    a2, b2 = (s if abs(s - a) <= reach else a), (e if abs(e - b) <= reach else b)
    return (a2, b2) if b2 - a2 >= MIN_LEN else (a, b)


def _num(v, lo, hi, default):
    try:
        return min(hi, max(lo, float(v)))
    except (TypeError, ValueError):
        return default


def own_clip(opts, tr, duration=0):
    """The one clip the user trimmed on the phone, ready to render; None if there isn't one."""
    c = opts.get("clip") if opts.get("mode") == "manual" else None
    if not c:
        return None
    a, b = max(0.0, float(c["start"])), float(c["end"])
    if duration:
        b = min(b, float(duration))
    b = min(b, a + MAX_LEN)
    if b - a < 1:
        raise RuntimeError("The part you picked is too short (or past the end of the video).")
    words = tr.get("words") or []
    a, b = _snap(words, a, b)
    hook = str(c.get("hook") or "").strip()[:120]
    said = " ".join(str(w.get("w", "")) for w in [w for w in words if a - 0.05 <= float(w["s"]) < b][:9])
    title = hook or (said[:1].upper() + said[1:] + "…" if said else f"My clip {project.fmt_time(a)}")
    layout = c.get("layout") if c.get("layout") in LAYOUTS else "fit"
    clip = {"id": "c01", "start": round(a, 2), "end": round(b, 2), "title": title[:90], "hook": hook,
            "hook_on": bool(hook), "thumb_text": hook[:40], "score": 0, "manual": True, "reason": "Picked by you",
            "status": "queued", "layout": layout, "caption_style": opts.get("caption_style", "Bold Pop")}
    if layout == "center":
        clip.update(crop_x=_num(c.get("crop_x"), 0, 1, 0.5), crop_y=_num(c.get("crop_y"), 0, 1, 0.5),
                    crop_zoom=_num(c.get("crop_zoom"), 1, 3, 1.0))
    return clip
