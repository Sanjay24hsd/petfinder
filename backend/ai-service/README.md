# PetNova AI service (Python)

Checks that uploaded photos really show a pet, detects the species, and returns a CLIP embedding used for matching.

## Run locally
```bash
cd backend/ai-service
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```
Then set `VITE_AI_URL=http://localhost:8000` in `frontend/.env`.

## Deploy
Any container host works (Render, Railway, Fly.io, Google Cloud Run, a small VPS):
`docker build -t petnova-ai . && docker run -p 8000:8000 petnova-ai`

## Environment variables
| Variable | Purpose |
|---|---|
| `ALLOWED_ORIGINS` | Comma-separated site URLs allowed by CORS (default `*`; set to your domain in production) |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | If both are set, only signed-in users with a verified e-mail may call `/analyze` |
| `PET_THRESHOLD` | Pet probability needed to accept a photo (default `0.60`) |
| `CLIP_MODEL` | Default `openai/clip-vit-base-patch32`. Any 512-d CLIP model (e.g. `openai/clip-vit-base-patch16`) works without schema changes |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Optional Google Gemini key (default model `gemini-2.5-flash`) for multimodal missing-pet post generation & found-pet feature comparison |

## Without this service
If `VITE_AI_URL` is empty, the web app runs the same CLIP model in the visitor's browser (about 90 MB, cached after the first use).
That keeps everything working, but a server check is harder to bypass and faster on low-end phones.

## Accuracy
Not measured yet. Collect real lost/found photo pairs, then adjust the thresholds in Admin > AI matching and `PET_THRESHOLD`.
