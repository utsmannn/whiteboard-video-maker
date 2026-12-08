# Voice-over requests by hand

`scripts/voice.py` covers both services. Use these requests when Python is missing, or to try
something the script does not offer. Keep the key in a header and read it from the environment,
so it never appears in a command, a URL or a log. To take one variable from a `.env` without
running the file: `export GEMINI_API_KEY="$(grep -m1 '^GEMINI_API_KEY=' .env | cut -d= -f2-)"`.

Get the lines with `whiteboard narration scene.json --format json` and speak each `text` as it
is, into `voice/<n>.wav` or `voice/<n>.mp3`, where `<n>` is the line's `n`.

## ElevenLabs

```sh
curl -sS -f -X POST "https://api.elevenlabs.io/v1/text-to-speech/$VOICE_ID?output_format=mp3_44100_128" \
  -H "xi-api-key: $ELEVENLABS_API_KEY" -H "Content-Type: application/json" \
  -d '{"text": "Why does an app feel fast?", "model_id": "eleven_multilingual_v2"}' \
  -o voice/1.mp3
```

The response body is the audio. `output_format=pcm_22050` returns raw 16-bit mono PCM instead,
which needs a WAV header before the binary can read it. Errors come as JSON with
`detail.message`: 401 means the key was refused, 402 or a quota message that credits ran out,
404 an unknown voice id. Leaving `model_id` out uses the account's default model.

Voices on the account:

```sh
curl -sS "https://api.elevenlabs.io/v2/voices?page_size=100" -H "xi-api-key: $ELEVENLABS_API_KEY"
```

Each entry has `voice_id`, `name`, `category` and `labels` (language, accent, gender, age).
Other regions have their own host, such as `api.eu.residency.elevenlabs.io`.

## Google Gemini

```sh
curl -sS -X POST "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash-tts:generateContent" \
  -H "x-goog-api-key: $GEMINI_API_KEY" -H "Content-Type: application/json" \
  -d '{
    "contents": [{"role": "user", "parts": [{"text": "## Transcript:\nWhy does an app feel fast?"}]}],
    "generationConfig": {
      "responseModalities": ["AUDIO"],
      "speechConfig": {"voiceConfig": {"prebuiltVoiceConfig": {"voiceName": "Kore"}}}
    }
  }' > line1.json
jq -r '.candidates[0].content.parts[0].inlineData.data' line1.json | base64 --decode > voice/1.wav
```

The audio comes base64-encoded in `candidates[0].content.parts[0].inlineData.data`. Gemini 3.8
TTS models return a complete WAV (24 kHz, mono, 16-bit). Older TTS models return raw PCM, with
`mimeType` `audio/L16;codec=pcm;rate=24000`, which needs a WAV header. Now and then a response
holds no audio (a `finishReason` such as `OTHER`); sending the same request again usually works.
`streamGenerateContent` returns a JSON array of chunks with raw PCM to join in order.

- Delivery: add `"speechMetadata": {"style": "warm and slow, for children"}` next to `text`.
- Voices: a prebuilt name such as Kore goes in `prebuiltVoiceConfig.voiceName`. A voice from the
  voice library, or one designed in Google AI Studio, goes in `voiceConfig.voice` as its id.
- Listing voices: `curl -sS -G "https://generativelanguage.googleapis.com/v1beta/voices" -H
  "x-goog-api-key: $GEMINI_API_KEY" --data-urlencode "language_code=id-ID"`.
- Errors come as JSON with `error.message`. A refused key answers 400 or 403, a used-up quota 429.
