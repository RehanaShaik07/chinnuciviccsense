# CivicSense AI — Flask AI / ML Server

Implements the **ML / AI Processing Layer** from the CivicSense AI architecture (Port `5001`):

- `GET /health` — Server status, active model mode, supported classes
- `POST /ai/validate` — Civic issue image validation (YOLOv8 / TensorFlow CNN `civic_model.keras` with automatic fallback classifier), returns class, confidence, top predictions, and issue-type match/mismatch result
- `POST /ai/analyze-text` — NLP classification for text & voice transcripts (detects issue type, urgency/priority, sentiment, keywords, and auto-generates title)
- `POST /ai/predict` — Predictive analytics forecasting 7-day and 30-day civic issues using historical complaints, weather/monsoon conditions, and demographic density

## Running Locally

```bash
# Quick start (works even without pip/TensorFlow installed via stdlib fallback)
py -3 app.py

# Or with full ML dependencies
pip install -r requirements.txt
python app.py
```

## Optional Model Weights

Place trained weights in `ai-server/models/`:
- `ai-server/models/civic_model.keras` — TensorFlow CNN model
- `ai-server/models/best.pt` or `yolov8n.pt` — YOLOv8 model
