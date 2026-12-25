"""The `clips` branch of the phone repository: where finished clips, results and job states live.
Used by the GitHub cloud worker and by the laptop (when it makes clips for the phone).

  index.json                 newest jobs first; each has a status:
                               done          clips are ready
                               error         something failed (see "error")
                               laptop        YouTube blocked the cloud; waiting for the laptop
                               laptop-working  the laptop is making the clips ("stage" says what it's doing)
                               working       the cloud is making the clips
                               cancelled     stopped from the phone (nothing more is written for it)
                             While a job is working, result.json already lists the picked moments and each clip
                             is added as soon as it's rendered, so the phone can show them one by one.
  jobs/<job>/request.json    the link and options the phone sent (for the laptop)
  jobs/<job>/result.json     clips, scores, AI titles and hashtags
  jobs/<job>/<clip>.mp4/.jpg the clips and thumbnails

Every change is one squashed orphan commit, so old clips never pile up in the repository's history."""
import json
import os
import shutil
import subprocess
import tempfile
import time
from pathlib import Path

KEEP_JOBS = 20
BUDGET = 3 * 1024 ** 3                         # the clips branch stays under ~3 GB: oldest jobs go first
PHONE_MAX = 40 * 1024 ** 2                     # clips bigger than this get a lighter phone copy
COVER_S = 0.6                                  # how long the thumbnail shows at the very end of the phone copy
COVER_COPY = "phone_cover.mp4"
SHORTS_MAX = 180.0


class Cancelled(Exception):
    """The phone cancelled this job: stop making it."""
NO_WINDOW = 0x08000000 if os.name == "nt" else 0


def _git(*args, cwd, check=True):
    r = subprocess.run(["git", *args], cwd=cwd, capture_output=True, text=True, creationflags=NO_WINDOW)
    if check and r.returncode != 0:
        raise RuntimeError(f"git {args[0]}: {r.stderr.strip()[-300:]}")
    return r


def update(remote, change, say=print, message="update"):
    """Fetch the branch, let change(workdir, index) edit files and return the new index, push.
    Retries when someone else pushed at the same moment."""
    for attempt in range(6):
        with tempfile.TemporaryDirectory() as tmp:
            w = Path(tmp)
            _git("init", "-q", cwd=w)
            _git("config", "user.name", "ClipIn", cwd=w)
            _git("config", "user.email", "clipin@users.noreply.github.com", cwd=w)
            _git("remote", "add", "origin", remote, cwd=w)
            have = _git("fetch", "-q", "--depth", "1", "origin", "clips", cwd=w, check=False).returncode == 0
            lease = ""
            if have:
                lease = _git("rev-parse", "FETCH_HEAD", cwd=w).stdout.strip()
                _git("checkout", "-q", "FETCH_HEAD", "--", ".", cwd=w)
            index = json.loads((w / "index.json").read_text(encoding="utf-8")) if (w / "index.json").exists() else []
            index = change(w, index)
            index = index[:KEEP_JOBS]
            keep = {j["job"] for j in index}
            if (w / "jobs").is_dir():                  # cleared from the phone, or older than the last 20
                for d in (w / "jobs").iterdir():
                    if d.name not in keep:
                        shutil.rmtree(d, ignore_errors=True)
            index = _fit_budget(w, index)
            (w / "index.json").write_text(json.dumps(index, ensure_ascii=False, indent=1), encoding="utf-8")
            _git("checkout", "-q", "--orphan", "fresh", cwd=w)
            _git("add", "-A", cwd=w)
            _git("commit", "-q", "-m", message, cwd=w)
            push = ["push", "-q", f"--force-with-lease=clips:{lease}" if lease else "--force", "origin",
                    "HEAD:refs/heads/clips"]
            if _git(*push, cwd=w, check=False).returncode == 0:
                return index
        say("Someone else saved at the same moment, trying again...")
        time.sleep(3 + attempt * 2)
    raise RuntimeError("Couldn't save to the clips branch (too many jobs at once).")


def _fit_budget(w, index):
    """Drop the oldest finished jobs until the branch is under BUDGET (jobs still being made are kept)."""
    def size(job):
        d = w / "jobs" / job
        return sum(f.stat().st_size for f in d.rglob("*") if f.is_file()) if d.is_dir() else 0
    sizes = {j["job"]: size(j["job"]) for j in index}
    total = sum(sizes.values())
    keep = list(index)
    for j in reversed(index):                          # oldest first
        if total <= BUDGET:
            break
        if j.get("status") in ("working", "laptop", "laptop-working"):
            continue
        keep.remove(j)
        total -= sizes[j["job"]]
        shutil.rmtree(w / "jobs" / j["job"], ignore_errors=True)
    return keep


def phone_copy(file, cover=None):
    """The clip as the phone gets it: 1080x1920, small enough for GitHub, and with the thumbnail as the very last
    COVER_S seconds. The YouTube app on a phone picks a thumbnail from the video's own frames, so this is how our
    thumbnail can be chosen there. Without a cover, small clips are sent as they are. Cached next to the clip."""
    from core import media
    src = Path(file)
    cover = Path(cover) if cover and Path(cover).exists() else None
    if not cover and src.stat().st_size <= PHONE_MAX:
        return src
    out = src.with_name(COVER_COPY if cover else "phone.mp4")
    newest = max(f.stat().st_mtime for f in (src, cover) if f)
    if out.exists() and out.stat().st_mtime >= newest:
        return out
    info = media.probe(src)
    dur = max(1.0, info["duration"])
    mbit = 8 / 1e6 / dur
    size = src.stat().st_size
    rate = 6.0 if size > PHONE_MAX else min(12.0, size * mbit * 1.1)       # small clips keep their quality
    rate = min(rate, 85 * 1024 ** 2 * mbit)                                # GitHub refuses files over 100 MB
    limit = ["-maxrate", f"{rate:.2f}M", "-bufsize", f"{rate * 2:.2f}M", "-profile:v", "high"]
    v = (["-c:v", "h264_nvenc", "-preset", "p5", "-rc", "vbr", "-cq", "27" if size > PHONE_MAX else "23",
          "-b:v", f"{rate * 0.83:.2f}M", *limit]
         if media.nvenc_ok() else ["-c:v", "libx264", "-preset", "veryfast", "-crf", "25" if size > PHONE_MAX else "22", *limit])
    tmp = src.with_name("phone.tmp.mp4")
    if not cover:
        args = ["-i", src, *v, "-c:a", "copy"]
    else:
        w, h, fps = info["width"], info["height"], f"{info['fps']:.3f}"
        body = SHORTS_MAX - COVER_S if SHORTS_MAX - COVER_S < dur <= SHORTS_MAX + 0.5 else dur   # stay a Short
        same = f"fps={fps},format=yuv420p,setsar=1,settb=AVTB"
        args = ["-t", f"{body:.3f}", "-i", src, "-loop", "1", "-framerate", fps, "-t", COVER_S, "-i", cover]
        graph = (f"[0:v]{same}[a];[1:v]scale={w}:{h}:force_original_aspect_ratio=increase:out_range=tv,"
                 f"crop={w}:{h},{same}[b];")
        if info["has_audio"]:
            sound = "aresample=48000,aformat=channel_layouts=stereo"
            args += ["-f", "lavfi", "-t", COVER_S, "-i", "anullsrc=r=48000:cl=stereo"]
            graph += f"[0:a]{sound}[s];[2:a]{sound}[q];[a][s][b][q]concat=n=2:v=1:a=1[v][o]"
            args += ["-filter_complex", graph, "-map", "[v]", "-map", "[o]", "-c:a", "aac", "-b:a", "192k"]
        else:
            args += ["-filter_complex", graph + "[a][b]concat=n=2:v=1:a=0[v]", "-map", "[v]"]
        args += ["-r", fps, *v]
    try:
        media.run([*args, "-movflags", "+faststart", tmp.name], cwd=str(src.parent))
        tmp.replace(out)
    finally:
        tmp.unlink(missing_ok=True)
    if cover:
        src.with_name("phone.mp4").unlink(missing_ok=True)       # the older copy, without the thumbnail
    return out


def _entry(index, job):
    return next((j for j in index if j.get("job") == job), None)


def set_entry(remote, job, say=print, request=None, **fields):
    """Create or update a job's line in index.json (and optionally store its request)."""
    def change(w, index):
        e = _entry(index, job)
        if e and e.get("status") == "cancelled":
            raise Cancelled(job)
        if not e:
            e = {"job": job, "created": time.time(), "clips": 0, "error": "", "thumb": ""}
            index.insert(0, e)
        e.update(fields)
        if request is not None:
            d = w / "jobs" / job
            d.mkdir(parents=True, exist_ok=True)
            (d / "request.json").write_text(json.dumps(request, ensure_ascii=False), encoding="utf-8")
        return index
    return update(remote, change, say, f"{job}: {fields.get('status', 'update')}")


def publish(remote, job, result, files, say=print, status=None, stage=""):
    """Save a job's clips, thumbnails, result.json and index line. status=None means finished (done/error);
    pass "working"/"laptop-working" to publish clips while the rest are still being made."""
    def change(w, index):
        e = _entry(index, job)
        if e and e.get("status") == "cancelled":
            raise Cancelled(job)
        d = w / "jobs" / job
        d.mkdir(parents=True, exist_ok=True)
        for src, name in files:
            shutil.copy2(src, d / name)
        (d / "result.json").write_text(json.dumps(result, ensure_ascii=False, indent=1), encoding="utf-8")
        index = [j for j in index if j.get("job") != job]
        index.insert(0, {"job": job, "title": result.get("title", ""), "created": result.get("created"),
                         "clips": len([c for c in result.get("clips", []) if c.get("file")]),
                         "error": result.get("error", ""),
                         "status": status or ("error" if result.get("error") else "done"), "stage": stage,
                         "total": len(result.get("clips", [])),
                         "by": result.get("by", "cloud"),
                         "thumb": next((c["thumb"] for c in result.get("clips", []) if c.get("thumb")), "")})
        index.sort(key=lambda j: -(j.get("created") or 0))
        return index
    update(remote, change, say, f"clips for {job}")
    if not status:
        say(f"Published {len(files)} files")


def build(job, p, by="cloud"):
    """result.json + the files to publish, from a ClipIn project (cloud or laptop)."""
    files, clips = [], []
    for c in p.get("clips", []):
        item = {k: c.get(k) for k in ("id", "title", "hook", "reason", "score", "start", "end", "caption_style",
                                      "status", "error", "yt", "manual")}
        item["duration"] = round(float(c["end"]) - float(c["start"]), 1)
        if c.get("status") == "done" and Path(c.get("file", "")).exists():
            cover = c.get("cover") if c.get("cover") and Path(c["cover"]).exists() else None
            try:
                vid = phone_copy(c["file"], cover)
            except Exception as e:                     # no phone copy: send the clip itself
                from core.log import log
                log.warning("phone copy of %s failed: %s", c.get("id"), e)
                vid = Path(c["file"])
            item["cover_end"] = vid.name == COVER_COPY  # the phone then says "slide to the end"
            files.append((str(vid), f"{c['id']}.mp4"))
            item["file"] = f"jobs/{job}/{c['id']}.mp4"
            pic = cover or c.get("thumb")
            if pic and Path(pic).exists():
                files.append((pic, f"{c['id']}.jpg"))
                item["thumb"] = f"jobs/{job}/{c['id']}.jpg"
        clips.append(item)
    clips.sort(key=lambda c: -int(c.get("score") or 0))
    result = {"job": job, "title": p.get("title", ""), "channel": p.get("channel", ""), "source": p.get("source", ""),
              "duration": p.get("duration"), "created": p.get("created"), "finished": time.time(),
              "options": p.get("options", {}), "ai": p.get("ai_used", ""), "clips": clips, "error": "", "by": by}
    return result, files
