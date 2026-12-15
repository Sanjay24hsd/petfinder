"""PetNova AI service (Python / FastAPI / PyTorch / CLIP).

POST /analyze   multipart "files" (1-5 images)
  -> per-photo pet verification + detected species, and ONE embedding (mean of the pet photos) for matching.

Why CLIP: one model gives both (a) zero-shot "is this a pet, and which animal" and (b) an image embedding that
can be compared with cosine similarity. Embeddings use horizontal-flip test-time augmentation, and several
photos of the same animal are averaged, which makes matching more stable.

IMPORTANT: matching thresholds must be calibrated on real photo pairs before you rely on them (Admin > AI matching).
"""
import base64
import io
import json
import os
import time

import httpx
import torch
from fastapi import FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from PIL import Image, ImageOps
from transformers import CLIPModel, CLIPProcessor

# The database column is vector(512). Keep a 512-d model (ViT-B/32 or ViT-B/16) unless you change the schema.
MODEL_ID = os.getenv("CLIP_MODEL", "openai/clip-vit-base-patch32")
PET_THRESHOLD = float(os.getenv("PET_THRESHOLD", "0.60"))
MAX_FILES = 5
MAX_BYTES = 8 * 1024 * 1024
SUPABASE_URL = os.getenv("SUPABASE_URL", "").rstrip("/")
SUPABASE_ANON_KEY = os.getenv("SUPABASE_ANON_KEY", "")
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "").strip()
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-2.5-flash")
ORIGINS = [o.strip() for o in os.getenv("ALLOWED_ORIGINS", "*").split(",") if o.strip()]
IDENTIFY_MIN_SIMILARITY = float(os.getenv("IDENTIFY_MIN_SIMILARITY", "0.50"))

# label -> species name used by PetNova
ANIMALS = {
    "a dog": "Dog", "a puppy": "Dog", "a cat": "Cat", "a kitten": "Cat",
    "a bird": "Bird", "a parrot": "Bird", "a pigeon": "Bird", "a cow": "Cow", "a calf": "Cow", "a buffalo": "Cow",
    "a goat": "Goat", "a horse": "Horse", "a rabbit": "Rabbit", "a sheep": "Sheep", "a pig": "Pig",
    "a hamster": "Other", "a guinea pig": "Other", "a tortoise": "Other",
}
NOT_PETS = [
    "a person", "a human face", "a selfie", "a car", "a motorcycle", "a building", "a landscape", "a plate of food",
    "a document with text", "a screenshot", "a cartoon drawing", "a toy", "a plant", "a piece of furniture",
    "a logo", "a wild animal in a forest", "an empty background",
]
TEMPLATES = ["a photo of {}.", "a close-up photo of {}.", "a blurry photo of {}.", "a photo of {} outdoors."]

device = "cuda" if torch.cuda.is_available() else "cpu"
model = CLIPModel.from_pretrained(MODEL_ID).to(device).eval()
processor = CLIPProcessor.from_pretrained(MODEL_ID)
LABELS = list(ANIMALS) + NOT_PETS


@torch.no_grad()
def _text_features() -> torch.Tensor:
    rows = []
    for label in LABELS:
        tok = processor(text=[t.format(label) for t in TEMPLATES], return_tensors="pt", padding=True).to(device)
        f = model.get_text_features(**tok)
        f = f / f.norm(dim=-1, keepdim=True)
        f = f.mean(dim=0)
        rows.append(f / f.norm())
    return torch.stack(rows)


TEXT = _text_features()
SCALE = model.logit_scale.exp().item()

app = FastAPI(title="PetNova AI", version="1.0")
app.add_middleware(CORSMiddleware, allow_origins=ORIGINS, allow_methods=["POST", "GET"], allow_headers=["*"])

_token_cache: dict[str, float] = {}


async def require_verified_user(authorization: str | None) -> None:
    """If SUPABASE_URL and SUPABASE_ANON_KEY are set, only signed-in users with a confirmed e-mail may call the API."""
    if not (SUPABASE_URL and SUPABASE_ANON_KEY):
        return
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(401, "Sign in required")
    token = authorization.split(" ", 1)[1]
    if _token_cache.get(token, 0) > time.time():
        return
    async with httpx.AsyncClient(timeout=8) as client:
        r = await client.get(f"{SUPABASE_URL}/auth/v1/user", headers={"Authorization": f"Bearer {token}", "apikey": SUPABASE_ANON_KEY})
    if r.status_code != 200:
        raise HTTPException(401, "Invalid session")
    if not r.json().get("email_confirmed_at"):
        raise HTTPException(403, "Verify your e-mail address first")
    if len(_token_cache) > 2000:
        _token_cache.clear()
    _token_cache[token] = time.time() + 60


def _open(data: bytes) -> Image.Image:
    try:
        img = Image.open(io.BytesIO(data))
        img = ImageOps.exif_transpose(img).convert("RGB")
    except Exception:
        raise HTTPException(400, "One of the files is not a readable image")
    img.thumbnail((1600, 1600))
    return img


@torch.no_grad()
def _analyze_image(img: Image.Image) -> tuple[dict, torch.Tensor]:
    flipped = ImageOps.mirror(img)
    inputs = processor(images=[img, flipped], return_tensors="pt").to(device)
    feats = model.get_image_features(**inputs)
    feats = feats / feats.norm(dim=-1, keepdim=True)
    emb = feats.mean(dim=0)
    emb = emb / emb.norm()

    probs = (SCALE * (feats[0] @ TEXT.T)).softmax(dim=-1).cpu().tolist()
    species_scores: dict[str, float] = {}
    pet_probability = 0.0
    for label, p in zip(LABELS, probs):
        if label in ANIMALS:
            pet_probability += p
            species_scores[ANIMALS[label]] = species_scores.get(ANIMALS[label], 0.0) + p
    detected = max(species_scores, key=species_scores.get) if species_scores else None
    return (
        {
            "is_pet": pet_probability >= PET_THRESHOLD,
            "pet_probability": round(pet_probability, 4),
            "detected_species": detected if pet_probability >= PET_THRESHOLD else None,
            "species_scores": {k: round(v, 4) for k, v in sorted(species_scores.items(), key=lambda kv: -kv[1])[:3]},
        },
        emb,
    )


@app.get("/health")
def health():
    return {"ok": True, "model": MODEL_ID, "device": device, "pet_threshold": PET_THRESHOLD}


def _visual_category(similarity: float) -> str:
    if similarity >= 0.80:
        return "Very high visual similarity"
    if similarity >= 0.65:
        return "High visual similarity"
    if similarity >= IDENTIFY_MIN_SIMILARITY:
        return "Potential match"
    return "Below threshold"


@app.post("/identify-pet")
async def identify_pet(
    files: list[UploadFile] = File(...),
    species: str | None = Form(default=None),
    authorization: str | None = Header(default=None),
):
    """Verify a captured photo, embed it and rank visually similar public pet profiles.

    Guests may call this endpoint: it only returns privacy-safe columns produced by the
    identify_pet_candidates SECURITY DEFINER RPC. No owner contact details or embeddings
    are ever exposed. A similarity is a visual hint, never a confirmed identity.
    """
    if not 1 <= len(files) <= MAX_FILES:
        raise HTTPException(400, f"Send between 1 and {MAX_FILES} photos")

    photos, pet_embeddings = [], []
    for f in files:
        data = await f.read()
        if len(data) > MAX_BYTES:
            raise HTTPException(413, "Photo is larger than 8 MB")
        verdict, emb = _analyze_image(_open(data))
        photos.append(verdict)
        if verdict["is_pet"]:
            pet_embeddings.append(emb)

    if not pet_embeddings:
        raise HTTPException(400, "The photo does not appear to show a pet. Please use a clearer photo.")

    mean = torch.stack(pet_embeddings).mean(dim=0)
    embedding = (mean / mean.norm()).cpu().tolist()
    detected = photos[0]["detected_species"] or species or None

    matches: list[dict] = []
    candidates_available = False
    if SUPABASE_URL and SUPABASE_ANON_KEY:
        try:
            async with httpx.AsyncClient(timeout=20) as client:
                r = await client.post(
                    f"{SUPABASE_URL}/rest/v1/rpc/identify_pet_candidates",
                    headers={
                        "apikey": SUPABASE_ANON_KEY,
                        "Authorization": f"Bearer {SUPABASE_ANON_KEY}",
                        "Content-Type": "application/json",
                    },
                    json={
                        "query_embedding": "[" + ",".join(str(x) for x in embedding) + "]",
                        "query_species": detected,
                        "lim": 10,
                        "min_similarity": IDENTIFY_MIN_SIMILARITY,
                    },
                )
            if r.status_code == 200:
                matches = r.json() or []
                candidates_available = True
        except Exception as exc:
            raise HTTPException(502, f"Could not reach the pet profile index: {exc}")

    ranked = []
    for m in matches:
        sim = float(m.get("similarity") or 0)
        if sim <= IDENTIFY_MIN_SIMILARITY:
            continue
        ranked.append({
            **m,
            "similarity": round(sim, 4),
            "similarity_percent": round(sim * 100),
            "category": _visual_category(sim),
            "requires_manual_review": True,
        })
    ranked.sort(key=lambda x: x["similarity"], reverse=True)

    return {
        "model": MODEL_ID,
        "provider": "server",
        "analysis": photos[0],
        "embedding": embedding,
        "detected_species": detected,
        "matches": ranked[:10],
        "min_similarity": IDENTIFY_MIN_SIMILARITY,
        "candidates_available": candidates_available,
        "notice": "Visual similarity only. A match is not a confirmed identity.",
    }


@app.post("/analyze")
async def analyze(files: list[UploadFile] = File(...), authorization: str | None = Header(default=None)):
    await require_verified_user(authorization)
    if not 1 <= len(files) <= MAX_FILES:
        raise HTTPException(400, f"Send between 1 and {MAX_FILES} photos")
    photos, pet_embeddings = [], []
    for f in files:
        data = await f.read()
        if len(data) > MAX_BYTES:
            raise HTTPException(413, "Photo is larger than 8 MB")
        verdict, emb = _analyze_image(_open(data))
        photos.append(verdict)
        if verdict["is_pet"]:
            pet_embeddings.append(emb)
    embedding = None
    if pet_embeddings:
        m = torch.stack(pet_embeddings).mean(dim=0)
        embedding = (m / m.norm()).cpu().tolist()
    return {"model": MODEL_ID, "photos": photos, "embedding": embedding}


async def _call_gemini_json(parts: list[dict]) -> dict | None:
    if not GEMINI_API_KEY:
        return None
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{GEMINI_MODEL}:generateContent?key={GEMINI_API_KEY}"
    try:
        async with httpx.AsyncClient(timeout=25) as client:
            resp = await client.post(
                url,
                json={
                    "contents": [{"role": "user", "parts": parts}],
                    "generationConfig": {"temperature": 0.3, "responseMimeType": "application/json"},
                },
            )
        if resp.status_code != 200:
            return {"_error": f"Gemini HTTP {resp.status_code}"}
        data = resp.json()
        txt = data.get("candidates", [{}])[0].get("content", {}).get("parts", [{}])[0].get("text")
        return json.loads(txt) if txt else {"_error": "Empty response from Gemini"}
    except Exception as exc:
        return {"_error": str(exc)}


@app.post("/gemini/generate-missing-post")
async def gemini_generate_missing_post(
    payload: str = Form(...),
    files: list[UploadFile] = File(default=[]),
    authorization: str | None = Header(default=None),
):
    await require_verified_user(authorization)
    try:
        pet = json.loads(payload)
    except Exception:
        raise HTTPException(400, "Invalid JSON payload")

    # Never rely on private owner PII; only safe public fields are forwarded
    safe_pet = {
        k: pet.get(k)
        for k in ("license_no", "name", "species", "breed", "age", "gender", "color", "marks", "last_seen_location", "city", "last_seen_at", "description", "qr_identify_url")
    }

    def fallback(reason: str):
        sp = str(safe_pet.get("species") or "Pet").replace(" ", "")
        city = str(safe_pet.get("city") or "Community").replace(" ", "")
        nm = str(safe_pet.get("name") or "Missing Pet")
        lic = safe_pet.get("license_no") or ""
        return {
            "gemini_configured": bool(GEMINI_API_KEY),
            "ai_provider": "fallback_template",
            "warning": reason,
            "title": f"MISSING {sp.upper()}: {nm} ({lic})".strip(),
            "warning_banner": f"URGENT MISSING PET ALERT – Last seen near {safe_pet.get('last_seen_location')}, {safe_pet.get('city')}. Do not chase; report sighting or scan QR.",
            "caption": "\n\n".join(filter(None, [
                f"MISSING PET ALERT: Have you seen {nm}?",
                f"{nm} is a {' '.join(filter(None, [safe_pet.get('age'), safe_pet.get('color'), safe_pet.get('breed'), safe_pet.get('species')]))} (ID: {lic}).",
                f"Distinctive markings: {safe_pet.get('marks')}." if safe_pet.get("marks") else None,
                f"Last seen near {safe_pet.get('last_seen_location')}, {safe_pet.get('city')}.",
                f"Details: {safe_pet.get('description')}" if safe_pet.get("description") else None,
                f"If spotted, open the PetNova QR ID link: {safe_pet.get('qr_identify_url')}",
            ])),
            "hashtags": f"#MissingPet #PetNova #Find{nm.replace(' ', '')} #Lost{sp} #{city}Pets",
            "visual_summary": f"{' '.join(filter(None, [safe_pet.get('color'), safe_pet.get('breed'), safe_pet.get('species')]))}.",
        }

    if not GEMINI_API_KEY:
        return fallback("GEMINI_API_KEY is not configured in ai-service; generated local template for owner review.")

    parts = [{
        "text": (
            "You are an AI assistant for PetNova. Generate a compassionate, Instagram-style missing-pet announcement from the authorized JSON and photos. "
            "Never include phone numbers, emails, or home street addresses. Return JSON with keys: title, warning_banner, caption, hashtags, visual_summary.\n"
            f"Pet data: {json.dumps(safe_pet)}"
        )
    }]
    for f in files[:4]:
        raw = await f.read()
        if raw:
            parts.append({"inlineData": {"mimeType": f.content_type or "image/jpeg", "data": base64.b64encode(raw).decode()}})

    res = await _call_gemini_json(parts)
    if not res or "_error" in res:
        return fallback(res.get("_error", "Gemini call failed") if res else "Gemini unavailable")
    return {"gemini_configured": True, "ai_provider": f"gemini:{GEMINI_MODEL}", "warning": None, **res}


@app.post("/gemini/analyze-found-pet")
async def gemini_analyze_found_pet(
    file: UploadFile = File(...),
    notes: str = Form(default=""),
    species_hint: str = Form(default=""),
    authorization: str | None = Header(default=None),
):
    await require_verified_user(authorization)
    if not GEMINI_API_KEY:
        return {
            "gemini_configured": False,
            "ai_provider": "clip_only",
            "species": species_hint or "Unknown",
            "breed_characteristics": "Set GEMINI_API_KEY in ai-service to enable Gemini breed/feature analysis",
            "fur_color": "",
            "facial_features": "",
            "body_characteristics": "",
            "distinctive_markings": notes,
            "ear_shape": "",
            "tail_characteristics": "",
            "summary": "CLIP visual embedding matching is active. Configure GEMINI_API_KEY for multimodal visual feature descriptions.",
        }
    raw = await file.read()
    parts = [
        {
            "text": (
                f"Analyze this found pet photo. Finder note: {notes}. Hint: {species_hint}. "
                "Return JSON: species, breed_characteristics, fur_color, facial_features, body_characteristics, distinctive_markings, ear_shape, tail_characteristics, other_visible_features, summary."
            )
        },
        {"inlineData": {"mimeType": file.content_type or "image/jpeg", "data": base64.b64encode(raw).decode()}},
    ]
    res = await _call_gemini_json(parts)
    if not res or "_error" in res:
        return {"gemini_configured": True, "ai_provider": "error", "error": res.get("_error") if res else "Failed"}
    return {"gemini_configured": True, "ai_provider": f"gemini:{GEMINI_MODEL}", **res}


@app.post("/gemini/compare-pets")
async def gemini_compare_pets(
    found_file: UploadFile = File(...),
    ref_files: list[UploadFile] = File(...),
    candidate_json: str = Form(default="{}"),
    authorization: str | None = Header(default=None),
):
    await require_verified_user(authorization)
    if not GEMINI_API_KEY:
        return {
            "gemini_configured": False,
            "match_confidence": None,
            "matching_features": [],
            "differing_features": [],
            "reasoning": "GEMINI_API_KEY not configured; relying on CLIP embedding similarity.",
            "requires_manual_review": True,
        }
    parts = [{
        "text": (
            f"Compare Image 1 (found pet) against Images 2+ (registered missing pet: {candidate_json}). "
            "Never claim confirmed identity. Return JSON: match_confidence (0-100), matching_features (list), differing_features (list), reasoning (string), requires_manual_review (true)."
        )
    }]
    f_raw = await found_file.read()
    parts.append({"inlineData": {"mimeType": found_file.content_type or "image/jpeg", "data": base64.b64encode(f_raw).decode()}})
    for rf in ref_files[:3]:
        r_raw = await rf.read()
        if r_raw:
            parts.append({"inlineData": {"mimeType": rf.content_type or "image/jpeg", "data": base64.b64encode(r_raw).decode()}})
    res = await _call_gemini_json(parts)
    if not res or "_error" in res:
        return {"gemini_configured": True, "match_confidence": None, "reasoning": res.get("_error") if res else "Failed", "requires_manual_review": True}
    return {"gemini_configured": True, "requires_manual_review": True, **res}
