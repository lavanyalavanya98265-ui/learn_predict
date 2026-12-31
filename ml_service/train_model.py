"""
LearnPredict Phase 2 – External scikit-learn Model Training Script
Generates learnpredict_model.pkl and learnpredict_features.pkl for FastAPI inference.
"""
import joblib
import numpy as np
from sklearn.ensemble import RandomForestClassifier
from sklearn.model_selection import train_test_split
from sklearn.metrics import accuracy_score

FEATURES = ["IA1", "IA2", "Quiz", "Assignment", "Topic_Test"]
CLASSES = ["Excellent", "Good", "Average", "Needs Improvement"]

def generate_dataset(n_samples: int = 600, seed: int = 42):
    rng = np.random.default_rng(seed)
    X = rng.uniform(22, 99, size=(n_samples, 5))
    # Weighted composite academic signal + slight variance realism
    weighted = (
        0.24 * X[:, 0]
        + 0.26 * X[:, 1]
        + 0.15 * X[:, 2]
        + 0.15 * X[:, 3]
        + 0.20 * X[:, 4]
    )
    y = []
    for i, score in enumerate(weighted):
        consistency_penalty = 3.0 if np.std(X[i]) > 18 else 0.0
        eff = score - consistency_penalty
        if eff >= 80:
            y.append("Excellent")
        elif eff >= 68:
            y.append("Good")
        elif eff >= 54:
            y.append("Average")
        else:
            y.append("Needs Improvement")
    return X, np.array(y)

if __name__ == "__main__":
    X, y = generate_dataset()
    X_train, X_test, y_train, y_test = train_test_split(X, y, test_size=0.2, random_state=42, stratify=y)
    clf = RandomForestClassifier(n_estimators=120, max_depth=8, random_state=42)
    clf.fit(X_train, y_train)
    acc = accuracy_score(y_test, clf.predict(X_test))
    joblib.dump(clf, "learnpredict_model.pkl")
    joblib.dump(FEATURES, "learnpredict_features.pkl")
    print(f"Saved learnpredict_model.pkl & learnpredict_features.pkl (test accuracy={acc:.4f})")
