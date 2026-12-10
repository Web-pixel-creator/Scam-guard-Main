# Voice-out prerecorded audio

Static SOS and high-risk Guardian voice tips live here (75 OGG/Opus assets total).
The Telegram bot checks this directory (and `dist/client/audio/voice-out` in built
Docker images) before calling Gemini/OpenAI TTS.

File naming:

- SOS («Слушать совет», 45 files): `panic-{1..15}-{ru,uz,en}.ogg`
- High-risk («Коротко голосом», 30 files): `guardian-{threat,apk,card,code-call,code-message,penalty,transfer-call,transfer-message,payment,general}-{ru,uz,en}.ogg`

Validation:

```bash
npm run tts:validate-assets
```

Operational notes:

- Committed `.ogg` (Opus 48 kHz mono) files are the production Telegram Voice-out assets.
- Keep files 1–30 seconds and under 1.5 MB.
- Do not include user evidence, phone numbers, codes, card data, links, or
  passwords.
- The directory can be overridden with `VOICE_OUT_PRERECORDED_DIR`.
- Missing files fall back to the existing live TTS provider chain and then to
  text.
