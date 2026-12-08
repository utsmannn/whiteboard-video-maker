#!/usr/bin/env python3
"""Voice-over clips for a whiteboard scene, one per say line, from ElevenLabs or Google Gemini.

  voice.py key [elevenlabs|gemini] [--scene scene.json]
      Says where an API key was found (never the key itself). Exit 4 when there is none.
  voice.py voices elevenlabs|gemini [--language L] [--search S]
      Lists the voices the key can use.
  voice.py speak elevenlabs|gemini scene.json --voice V [--model M] [--style S] [--out voice] [--force] [--dry-run]
      Writes <scene folder>/voice/1.wav, 2.wav, ... from `whiteboard narration`. A later run
      re-speaks only the lines whose text changed, or every line when the voice settings changed.

Keys come from the environment (ELEVENLABS_API_KEY or XI_API_KEY; GEMINI_API_KEY or GOOGLE_API_KEY)
or from a .env file in the scene's folder, the current folder, or a parent of either up to the
home folder. ELEVENLABS_BASE_URL and GEMINI_BASE_URL point at another server, such as
ElevenLabs' EU residency API.

Exit codes: 0 ok, 1 the service refused the request, 2 usage, 3 network or runtime problem, 4 no key.
Python 3.8 or newer, standard library only.
"""
import argparse
import base64
import json
import os
import re
import shlex
import shutil
import struct
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import wave

PROVIDERS = {
    "elevenlabs": {
        "env": ["ELEVENLABS_API_KEY", "XI_API_KEY"],
        "base_env": "ELEVENLABS_BASE_URL",
        "base": "https://api.elevenlabs.io",
        "keys_page": "https://elevenlabs.io/app/settings/api-keys",
    },
    "gemini": {
        "env": ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
        "base_env": "GEMINI_BASE_URL",
        "base": "https://generativelanguage.googleapis.com",
        "keys_page": "https://aistudio.google.com/apikey",
    },
}
GEMINI_MODEL = "gemini-3.8-flash-tts"
ELEVENLABS_RATE = 22050
GEMINI_RATE = 24000
AUDIO_EXTS = (".mp3", ".wav", ".m4a", ".aac", ".ogg", ".flac", ".opus")
MANIFEST = ".voice.json"


class Fail(Exception):
    def __init__(self, code, message, hint=None):
        super().__init__(message)
        self.code, self.message, self.hint = code, message, hint



def env_dirs(scene_dir):
    """The scene's folder, the current folder, then their parents up to the home folder."""
    home = os.path.realpath(os.path.expanduser("~"))
    seen, out = set(), []
    for start in [scene_dir, os.getcwd()]:
        if not start:
            continue
        d = os.path.realpath(start)
        for _ in range(12):
            if d not in seen:
                seen.add(d)
                out.append(d)
            parent = os.path.dirname(d)
            if d == home or parent == d:
                break
            d = parent
    return out


def read_env_file(path):
    values = {}
    try:
        with open(path, encoding="utf-8") as f:
            lines = f.read().splitlines()
    except (OSError, UnicodeDecodeError):
        return values
    for line in lines:
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        if line.startswith("export "):
            line = line[len("export "):]
        name, value = line.split("=", 1)
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "'\"":
            value = value[1:-1]
        else:
            value = value.split(" #", 1)[0].strip()
        values[name.strip()] = value
    return values


def find_key(provider, scene_dir=None):
    """(key, where) or (None, None). `where` names the variable and file, never the value."""
    names = PROVIDERS[provider]["env"]
    for name in names:
        value = os.environ.get(name, "").strip()
        if value:
            return value, "$" + name
    for d in env_dirs(scene_dir):
        path = os.path.join(d, ".env")
        if os.path.isfile(path):
            values = read_env_file(path)
            for name in names:
                if values.get(name):
                    return values[name], "%s in %s" % (name, path)
    return None, None


def need_key(provider, scene_dir):
    key, _ = find_key(provider, scene_dir)
    if key:
        return key
    p = PROVIDERS[provider]
    raise Fail(4, "no %s API key found (looked for %s in the environment and in .env files)" % (provider, " or ".join(p["env"])),
               "Ask the user to add %s=... to a .env file in the project folder, or to paste it in the chat. Keys: %s" % (p["env"][0], p["keys_page"]))



def api_message(body):
    try:
        j = json.loads(body)
    except ValueError:
        return body.strip()[:300]
    if isinstance(j, dict):
        err = j.get("error") or j.get("detail") or j
        if isinstance(err, dict):
            return str(err.get("message") or err.get("status") or err)[:300]
        return str(err)[:300]
    return str(j)[:300]


def http(method, url, headers, key, body=None, tries=3):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    host = urllib.parse.urlsplit(url).netloc
    for attempt in range(tries):
        req = urllib.request.Request(url, data=data, method=method, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=180) as r:
                return r.read(), r.headers.get("Content-Type", "")
        except urllib.error.HTTPError as e:
            message = api_message(e.read().decode("utf-8", "replace")).replace(key, "***")
            if e.code in (429, 500, 502, 503, 504) and attempt < tries - 1:
                wait = e.headers.get("Retry-After", "")
                time.sleep(min(float(wait), 30) if wait.replace(".", "", 1).isdigit() else 3 * (attempt + 1))
                continue
            hint = {
                401: "The key was refused. Check that it is complete and still active.",
                403: "The key has no access to this. Check its permissions (text to speech, voices) or the plan.",
                402: "The account is out of credits or needs a paid plan.",
                404: "Not found. Check the voice and the model name.",
                429: "Rate limit or quota reached. Wait a minute and run the same command again; finished clips are kept.",
            }.get(e.code)
            raise Fail(1, "%s answered HTTP %d: %s" % (host, e.code, message), hint)
        except (urllib.error.URLError, OSError) as e:
            if attempt < tries - 1:
                time.sleep(3)
                continue
            raise Fail(3, "could not reach %s: %s" % (host, getattr(e, "reason", e)))
    raise Fail(3, "could not reach %s" % host)


def base_url(provider):
    p = PROVIDERS[provider]
    return os.environ.get(p["base_env"], p["base"]).rstrip("/")



def write_wav(path, pcm, rate):
    tmp = path + ".tmp"
    with wave.open(tmp, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm)
    os.replace(tmp, path)


def save_audio(path, audio, rate):
    """Raw 16-bit PCM is wrapped in a WAV header; a WAV is rewritten so its sizes are right."""
    if audio[:4] == b"RIFF" and audio[8:12] == b"WAVE":
        fmt, data, i = None, None, 12
        while i + 8 <= len(audio):
            cid, size = audio[i:i + 4], struct.unpack("<I", audio[i + 4:i + 8])[0]
            if cid == b"fmt ":
                fmt = struct.unpack("<HHIIHH", audio[i + 8:i + 24])
            elif cid == b"data":
                end = len(audio) if size in (0, 0xFFFFFFFF) or i + 8 + size > len(audio) else i + 8 + size
                data = audio[i + 8:end]
                break
            i += 8 + size + (size & 1)
        if fmt and data is not None and fmt[0] == 1 and fmt[1] == 1 and fmt[5] == 16:
            write_wav(path, data, fmt[2])
        else:
            with open(path, "wb") as f:
                f.write(audio)
    else:
        write_wav(path, audio, rate)
    return wav_seconds(path)


def wav_seconds(path):
    try:
        with wave.open(path, "rb") as w:
            return w.getnframes() / float(w.getframerate())
    except (wave.Error, EOFError, OSError):
        return float("nan")



def speak_elevenlabs(key, text, voice, model, style):
    url = "%s/v1/text-to-speech/%s?output_format=pcm_%d" % (base_url("elevenlabs"), urllib.parse.quote(voice, safe=""), ELEVENLABS_RATE)
    body = {"text": text}
    if model:
        body["model_id"] = model
    audio, _ = http("POST", url, {"xi-api-key": key, "Content-Type": "application/json"}, key, body)
    if not audio:
        raise Fail(1, "ElevenLabs returned no audio")
    return audio, ELEVENLABS_RATE


def gemini_voice_config(voice):
    # A prebuilt voice is a capitalised name (Kore); a Voice Library or designed voice is an id.
    if re.fullmatch(r"[A-Z][a-z]+", voice):
        return {"prebuiltVoiceConfig": {"voiceName": voice}}
    return {"voice": voice}


def speak_gemini(key, text, voice, model, style):
    url = "%s/v1beta/models/%s:generateContent" % (base_url("gemini"), model or GEMINI_MODEL)
    part = {"text": "## Transcript:\n" + text}
    if style:
        part["speechMetadata"] = {"style": style}
    body = {
        "contents": [{"role": "user", "parts": [part]}],
        "generationConfig": {"responseModalities": ["AUDIO"], "speechConfig": {"voiceConfig": gemini_voice_config(voice)}},
    }
    headers = {"x-goog-api-key": key, "Content-Type": "application/json"}
    for attempt in range(3):
        raw, _ = http("POST", url, headers, key, body)
        try:
            resp = json.loads(raw)
        except ValueError:
            raise Fail(1, "Gemini answered with something other than JSON: %r" % raw[:120])
        audio, rate, reason = b"", GEMINI_RATE, None
        for chunk in resp if isinstance(resp, list) else [resp]:
            for cand in chunk.get("candidates", []):
                reason = cand.get("finishReason", reason)
                for p in cand.get("content", {}).get("parts", []):
                    d = p.get("inlineData") or p.get("inline_data")
                    if d and d.get("data"):
                        audio += base64.b64decode(d["data"])
                        m = re.search(r"rate=(\d+)", d.get("mimeType") or d.get("mime_type") or "")
                        if m:
                            rate = int(m.group(1))
            blocked = chunk.get("promptFeedback", {}).get("blockReason")
            if blocked:
                raise Fail(1, "Gemini blocked the line (%s): %s" % (blocked, text))
        if audio:
            return audio, rate
        # The TTS models now and then finish without audio; asking again usually works.
    raise Fail(1, "Gemini returned no audio three times (finishReason %s) for: %s" % (reason, text),
               "Try another voice or model, or rephrase the line.")


SPEAK = {"elevenlabs": speak_elevenlabs, "gemini": speak_gemini}



def whiteboard_bin():
    if os.environ.get("WHITEBOARD_BIN"):
        return shlex.split(os.environ["WHITEBOARD_BIN"])
    exe = shutil.which("whiteboard")
    fallback = os.path.expanduser("~/.local/bin/whiteboard")
    if not exe and os.access(fallback, os.X_OK):
        exe = fallback
    if not exe:
        raise Fail(3, "the whiteboard binary is not on PATH", "Install it (see the skill's Setup) or set WHITEBOARD_BIN.")
    return [exe]


def scene_lines(scene_path):
    """[(n, text)] in say order, from `whiteboard narration` so the clips match the subtitles."""
    try:
        with open(scene_path, encoding="utf-8") as f:
            scene = json.load(f)
    except (OSError, ValueError) as e:
        raise Fail(2, "cannot read %s: %s" % (scene_path, e))
    narration = scene.get("narration")
    # Clips that do not exist yet would make the binary refuse the scene.
    if isinstance(narration, dict):
        for k in ("clips", "lineDurations"):
            narration.pop(k, None)
    r = subprocess.run(whiteboard_bin() + ["narration", "-", "--format", "json"], input=json.dumps(scene),
                       capture_output=True, text=True, cwd=os.path.dirname(os.path.abspath(scene_path)))
    if r.returncode != 0:
        raise Fail(3 if r.returncode == 3 else 2, "`whiteboard narration` failed (exit %d): %s" % (r.returncode, (r.stderr or r.stdout).strip()[:600]),
                   "Get the scene past `whiteboard check` first.")
    lines = json.loads(r.stdout).get("lines", [])
    if not lines:
        raise Fail(2, "%s has no say lines to speak" % scene_path, "Put the narration on actions with `say`.")
    return [(int(l["n"]), l["text"]) for l in lines]


def clip_number(name):
    stem, ext = os.path.splitext(name)
    m = re.search(r"(\d+)\D*$", stem)
    return int(m.group(1)) if m and ext.lower() in AUDIO_EXTS else None



def cmd_key(args):
    scene_dir = os.path.dirname(os.path.abspath(args.scene)) if args.scene else None
    found_any = False
    for provider in [args.provider] if args.provider else list(PROVIDERS):
        _, where = find_key(provider, scene_dir)
        if where:
            found_any = True
            print("%-10s  found: %s" % (provider, where))
        else:
            p = PROVIDERS[provider]
            print("%-10s  not found (%s, in the environment or a .env file); keys: %s" % (provider, " or ".join(p["env"]), p["keys_page"]))
    return 0 if found_any else 4


def cmd_voices(args):
    key = need_key(args.provider, None)
    if args.provider == "elevenlabs":
        q = {"page_size": "100"}
        if args.search:
            q["search"] = args.search
        raw, _ = http("GET", "%s/v2/voices?%s" % (base_url("elevenlabs"), urllib.parse.urlencode(q)), {"xi-api-key": key}, key)
        voices = json.loads(raw).get("voices", [])
        lang = (args.language or "").lower()
        shown = 0
        for v in voices:
            labels = v.get("labels") or {}
            langs = {str(labels.get("language", "")).lower()} | {str(x.get("language", "")).lower() for x in v.get("verified_languages") or []}
            if lang and not any(l.startswith(lang) for l in langs if l):
                continue
            shown += 1
            info = ", ".join(str(labels[k]) for k in ("language", "accent", "gender", "age") if labels.get(k))
            print("%-22s  %-24s  %s%s" % (v.get("voice_id"), v.get("name", "")[:24], v.get("category", ""), "; " + info if info else ""))
        print("\n%d voices. Pass the id (first column) as --voice. Multilingual models speak any language they support with any voice." % shown)
    else:
        q = [("page_size", "100")]
        if args.language:
            q.append(("language_code", args.language))
        if args.search:
            q.append(("search", args.search))
        try:
            raw, _ = http("GET", "%s/v1beta/voices?%s" % (base_url("gemini"), urllib.parse.urlencode(q)), {"x-goog-api-key": key}, key)
        except Fail as e:
            if "HTTP 404" in e.message:
                raise Fail(1, "this API has no voice list", "See the voice table at https://ai.google.dev/gemini-api/docs/speech-generation and pass a name such as Kore.")
            raise
        voices = json.loads(raw).get("voices", [])
        for v in voices:
            print("%-28s  %-6s  %-7s  %s" % (v.get("id") or v.get("name"), v.get("language_code", ""), v.get("gender", ""), (v.get("description") or v.get("display_name") or "")[:70]))
        print("\n%d voices. Pass the first column as --voice; a prebuilt name such as Kore works as well." % len(voices))
    return 0


def cmd_speak(args):
    scene_path = os.path.abspath(args.scene)
    scene_dir = os.path.dirname(scene_path)
    lines = scene_lines(args.scene)
    out = os.path.join(scene_dir, args.out)
    settings = {"provider": args.provider, "voice": args.voice, "model": args.model or (GEMINI_MODEL if args.provider == "gemini" else None), "style": args.style}

    manifest_path = os.path.join(out, MANIFEST)
    try:
        with open(manifest_path, encoding="utf-8") as f:
            manifest = json.load(f)
    except (OSError, ValueError):
        manifest = {}
    same_voice = all(manifest.get(k) == v for k, v in settings.items())
    spoken = manifest.get("lines", {}) if same_voice else {}

    existing = os.listdir(out) if os.path.isdir(out) else []
    clashes = [name for name in existing if clip_number(name) is not None and name != "%d.wav" % clip_number(name)
               and clip_number(name) <= len(lines)]
    if clashes:
        raise Fail(2, "%s already holds clips this script did not name: %s" % (args.out, ", ".join(sorted(clashes)[:6])),
                   "Move them away, or pass --out with a new folder; the binary refuses two clips for one line.")

    todo = [(n, t) for n, t in lines
            if args.force or spoken.get(str(n)) != t or not os.path.isfile(os.path.join(out, "%d.wav" % n))]
    chars = sum(len(t) for _, t in todo)
    print("%s, voice %s%s: %d of %d lines to speak (%d characters)%s" % (
        args.provider, args.voice, ", model " + settings["model"] if settings["model"] else "", len(todo), len(lines), chars,
        "" if same_voice or not manifest else "; the voice settings changed, so every line is spoken again"), flush=True)
    if args.dry_run:
        for n, t in todo:
            print("  %d. %s" % (n, t))
        return 0

    key = need_key(args.provider, scene_dir) if todo else None
    os.makedirs(out, exist_ok=True)
    manifest = dict(settings, lines=spoken)
    for i, (n, text) in enumerate(todo, 1):
        audio, rate = SPEAK[args.provider](key, text, args.voice, args.model, args.style)
        secs = save_audio(os.path.join(out, "%d.wav" % n), audio, rate)
        manifest["lines"][str(n)] = text
        with open(manifest_path, "w", encoding="utf-8") as f:
            json.dump(manifest, f, ensure_ascii=False, indent=2)
        print("  %d/%d  line %d  %5.2f s  %s" % (i, len(todo), n, secs, text[:70]), flush=True)

    # Clips for lines that no longer exist, from earlier runs of this script.
    for name in existing:
        k = clip_number(name)
        if k is not None and k > len(lines) and name == "%d.wav" % k:
            os.remove(os.path.join(out, name))
            manifest["lines"].pop(str(k), None)
    manifest["lines"] = {k: v for k, v in manifest["lines"].items() if int(k) <= len(lines)}
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)

    total = sum(wav_seconds(os.path.join(out, "%d.wav" % n)) for n, _ in lines)
    rel = os.path.relpath(out, scene_dir)
    print("%s holds %d clips, %.1f s of speech. Set \"narration\": {\"clips\": \"%s\"} and run `whiteboard check`." % (rel, len(lines), total, rel))
    return 0


def main(argv=None):
    ap = argparse.ArgumentParser(prog="voice.py", description="Voice-over clips for a whiteboard scene from ElevenLabs or Google Gemini.")
    sub = ap.add_subparsers(dest="command")
    k = sub.add_parser("key", help="say where an API key was found, never the key")
    k.add_argument("provider", nargs="?", choices=list(PROVIDERS))
    k.add_argument("--scene", help="also look for a .env next to this scene")
    v = sub.add_parser("voices", help="list the voices the key can use")
    v.add_argument("provider", choices=list(PROVIDERS))
    v.add_argument("--language", help="e.g. id for ElevenLabs, id-ID for Gemini")
    v.add_argument("--search", help="text to look for in the voice names")
    s = sub.add_parser("speak", help="one clip per say line into <scene folder>/voice")
    s.add_argument("provider", choices=list(PROVIDERS))
    s.add_argument("scene")
    s.add_argument("--voice", required=True, help="an ElevenLabs voice id, or a Gemini voice name or id")
    s.add_argument("--model", help="default: %s for Gemini, the account default for ElevenLabs" % GEMINI_MODEL)
    s.add_argument("--style", help="Gemini only: how to speak, e.g. 'warm and slow, for children'")
    s.add_argument("--out", default="voice", help="folder next to the scene (default: voice)")
    s.add_argument("--force", action="store_true", help="speak every line again")
    s.add_argument("--dry-run", action="store_true", help="list the lines that would be spoken, call nothing")
    args = ap.parse_args(argv)
    if not args.command:
        ap.print_help()
        return 2
    if getattr(args, "style", None) and args.provider == "elevenlabs":
        print("voice.py: --style works with Gemini only", file=sys.stderr)
        return 2
    try:
        return {"key": cmd_key, "voices": cmd_voices, "speak": cmd_speak}[args.command](args)
    except Fail as e:
        sys.stdout.flush()
        print("voice.py: " + e.message, file=sys.stderr)
        if e.hint:
            print("  " + e.hint, file=sys.stderr)
        return e.code
    except KeyboardInterrupt:
        print("voice.py: stopped; finished clips are kept", file=sys.stderr)
        return 3


if __name__ == "__main__":
    sys.exit(main())
