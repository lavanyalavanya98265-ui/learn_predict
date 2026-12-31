"""
LearnPredict Phase 2 – FastAPI ML Prediction Endpoint
Run: uvicorn main:app --host 127.0.0.1 --port 8000
"""
from typing import Dict, List
import joblib
import numpy as np
from fastapi import FastAPI
from pydantic import BaseModel, Field

app = FastAPI(title="LearnPredict ML Service", version="2.0.0")

model = joblib.load("learnpredict_model.pkl")
features: List[str] = joblib.load("learnpredict_features.pkl")


class PredictRequest(BaseModel):
    IA1: float = Field(..., ge=0, le=100)
    IA2: float = Field(..., ge=0, le=100)
    Quiz: float = Field(..., ge=0, le=100)
    Assignment: float = Field(..., ge=0, le=100)
    Topic_Test: float = Field(..., ge=0, le=100)


@app.get("/health")
def health():
    return {"status": "ok", "features": features}


@app.post("/predict")
def predict(req: PredictRequest):
    row = np.array([[getattr(req, f) for f in features]])
    pred = str(model.predict(row)[0])
    probs_arr = model.predict_proba(row)[0]
    classes = [str(c) for c in model.classes_]
    probabilities: Dict[str, float] = {
        cls: round(float(prob), 4) for cls, prob in zip(classes, probs_arr)
    }
    confidence = round(float(np.max(probs_arr)), 4)
    return {
        "predicted_category": pred,
        "confidence": confidence,
        "probabilities": probabilities,
        "features_used": features,
        "model_source": "FastAPI scikit-learn (learnpredict_model.pkl)",
    }
