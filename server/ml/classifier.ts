import fs from 'node:fs';
import path from 'node:path';

export const ML_CLASSES = ['Excellent', 'Good', 'Average', 'Needs Improvement'] as const;
export type MLPerformanceCategory = (typeof ML_CLASSES)[number];

export const ML_FEATURES = ['IA1', 'IA2', 'Quiz', 'Assignment', 'Topic_Test'] as const;
export type MLFeatureName = (typeof ML_FEATURES)[number];

export interface TrainedModelArtifact {
  model_type: string;
  version: string;
  features: string[];
  classes: MLPerformanceCategory[];
  means: number[];
  stds: number[];
  weights: number[][]; // [numClasses][numFeatures]
  biases: number[]; // [numClasses]
  train_samples: number;
  test_samples: number;
  test_accuracy: number;
  feature_importances: Array<{ feature: string; importance: number }>;
  confusion_matrix: Record<string, Record<string, number>>;
  trained_at: string;
}

export interface MLPredictionResult {
  predicted_category: MLPerformanceCategory;
  confidence: number;
  probabilities: Record<MLPerformanceCategory, number>;
  feature_contributions: Array<{
    feature: string;
    value: number;
    contribution: number;
  }>;
  model_source: string;
  features_used: {
    IA1: number;
    IA2: number;
    Quiz: number;
    Assignment: number;
    Topic_Test: number;
  };
}

const MODEL_PATH = path.resolve(process.cwd(), 'server', 'ml', 'learnpredict_model.json');
const FEATURES_PATH = path.resolve(process.cwd(), 'server', 'ml', 'learnpredict_features.json');

let cachedModel: TrainedModelArtifact | null = null;

function createRng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function softmax(logits: number[]): number[] {
  const maxLogit = Math.max(...logits);
  const exps = logits.map((v) => Math.exp(v - maxLogit));
  const sum = exps.reduce((a, b) => a + b, 0);
  return exps.map((e) => e / sum);
}

function generateLabeledDataset(nSamples = 500, seed = 202604): Array<{ x: number[]; yIdx: number }> {
  const rng = createRng(seed);
  const dataset: Array<{ x: number[]; yIdx: number }> = [];

  for (let i = 0; i < nSamples; i++) {
    // Stratify across ability regimes so all 4 classes are well-represented
    const regime = i % 4;
    let center = 72;
    if (regime === 0) center = 86 + (rng() - 0.5) * 14; // Excellent
    else if (regime === 1) center = 73 + (rng() - 0.5) * 10; // Good
    else if (regime === 2) center = 59 + (rng() - 0.5) * 10; // Average
    else center = 42 + (rng() - 0.5) * 18; // Needs Improvement

    const clamp = (v: number) => Math.max(15, Math.min(100, Number(v.toFixed(1))));
    const ia1 = clamp(center + (rng() - 0.5) * 16);
    const ia2 = clamp(center + (rng() - 0.5) * 16);
    const quiz = clamp(center + (rng() - 0.5) * 18);
    const assignment = clamp(center + 2 + (rng() - 0.5) * 14);
    const topicTest = clamp(center - 1 + (rng() - 0.5) * 16);

    const x = [ia1, ia2, quiz, assignment, topicTest];
    const mean = x.reduce((s, v) => s + v, 0) / 5;
    const variance = x.reduce((s, v) => s + (v - mean) ** 2, 0) / 5;
    const std = Math.sqrt(variance);

    // Weighted academic signal with slight penalty for erratic assessment variance
    const weighted = 0.24 * ia1 + 0.26 * ia2 + 0.15 * quiz + 0.15 * assignment + 0.20 * topicTest;
    const effectiveScore = weighted - (std > 16 ? 2.5 : 0);

    let yIdx = 3; // Needs Improvement
    if (effectiveScore >= 80) yIdx = 0; // Excellent
    else if (effectiveScore >= 68) yIdx = 1; // Good
    else if (effectiveScore >= 54) yIdx = 2; // Average

    dataset.push({ x, yIdx });
  }

  // Deterministic shuffle
  for (let i = dataset.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [dataset[i], dataset[j]] = [dataset[j], dataset[i]];
  }
  return dataset;
}

export function trainAndSaveModel(): TrainedModelArtifact {
  const dataset = generateLabeledDataset(520, 202604);
  const splitIdx = Math.floor(dataset.length * 0.8);
  const trainSet = dataset.slice(0, splitIdx);
  const testSet = dataset.slice(splitIdx);

  const numFeatures = ML_FEATURES.length;
  const numClasses = ML_CLASSES.length;

  // Compute training feature means and stds
  const means = new Array(numFeatures).fill(0);
  for (const row of trainSet) {
    for (let f = 0; f < numFeatures; f++) means[f] += row.x[f];
  }
  for (let f = 0; f < numFeatures; f++) means[f] /= trainSet.length;

  const stds = new Array(numFeatures).fill(0);
  for (const row of trainSet) {
    for (let f = 0; f < numFeatures; f++) stds[f] += (row.x[f] - means[f]) ** 2;
  }
  for (let f = 0; f < numFeatures; f++) {
    stds[f] = Math.sqrt(stds[f] / trainSet.length) || 1;
  }

  const normalize = (x: number[]) => x.map((v, f) => (v - means[f]) / stds[f]);

  // Initialize weights and biases deterministically
  const weights: number[][] = Array.from({ length: numClasses }, () => new Array(numFeatures).fill(0));
  const biases: number[] = new Array(numClasses).fill(0);

  const epochs = 800;
  const lr = 0.3;
  const l2 = 0.005;

  for (let ep = 0; ep < epochs; ep++) {
    const gradW: number[][] = Array.from({ length: numClasses }, () => new Array(numFeatures).fill(0));
    const gradB: number[] = new Array(numClasses).fill(0);

    for (const sample of trainSet) {
      const z = normalize(sample.x);
      const logits = weights.map((wRow, c) =>
        wRow.reduce((sum, w, f) => sum + w * z[f], biases[c])
      );
      const probs = softmax(logits);

      for (let c = 0; c < numClasses; c++) {
        const target = c === sample.yIdx ? 1 : 0;
        const err = probs[c] - target;
        gradB[c] += err;
        for (let f = 0; f < numFeatures; f++) {
          gradW[c][f] += err * z[f];
        }
      }
    }

    const n = trainSet.length;
    for (let c = 0; c < numClasses; c++) {
      biases[c] -= lr * (gradB[c] / n);
      for (let f = 0; f < numFeatures; f++) {
        weights[c][f] -= lr * (gradW[c][f] / n + l2 * weights[c][f]);
      }
    }
  }

  // Evaluate on held-out test split
  let correct = 0;
  const confusion: Record<string, Record<string, number>> = {};
  for (const actualCls of ML_CLASSES) {
    confusion[actualCls] = {};
    for (const predCls of ML_CLASSES) confusion[actualCls][predCls] = 0;
  }

  for (const sample of testSet) {
    const z = normalize(sample.x);
    const logits = weights.map((wRow, c) =>
      wRow.reduce((sum, w, f) => sum + w * z[f], biases[c])
    );
    const probs = softmax(logits);
    let bestC = 0;
    for (let c = 1; c < numClasses; c++) {
      if (probs[c] > probs[bestC]) bestC = c;
    }
    if (bestC === sample.yIdx) correct++;
    confusion[ML_CLASSES[sample.yIdx]][ML_CLASSES[bestC]]++;
  }

  // Feature importance via normalized L2 magnitude across classes
  const rawImp = ML_FEATURES.map((_, f) =>
    Math.sqrt(weights.reduce((s, wRow) => s + wRow[f] ** 2, 0))
  );
  const impSum = rawImp.reduce((s, v) => s + v, 0) || 1;
  const featureImportances = ML_FEATURES.map((feat, f) => ({
    feature: feat,
    importance: Number(((rawImp[f] / impSum) * 100).toFixed(1)),
  })).sort((a, b) => b.importance - a.importance);

  const artifact: TrainedModelArtifact = {
    model_type: 'Multinomial Softmax Classifier (L2-Regularized)',
    version: '2.0.0',
    features: [...ML_FEATURES],
    classes: [...ML_CLASSES],
    means,
    stds,
    weights,
    biases,
    train_samples: trainSet.length,
    test_samples: testSet.length,
    test_accuracy: Number(((correct / testSet.length) * 100).toFixed(1)),
    feature_importances: featureImportances,
    confusion_matrix: confusion,
    trained_at: new Date().toISOString(),
  };

  fs.mkdirSync(path.dirname(MODEL_PATH), { recursive: true });
  fs.writeFileSync(MODEL_PATH, JSON.stringify(artifact, null, 2), 'utf8');
  fs.writeFileSync(FEATURES_PATH, JSON.stringify([...ML_FEATURES], null, 2), 'utf8');
  cachedModel = artifact;
  return artifact;
}

export function getTrainedModel(): TrainedModelArtifact {
  if (cachedModel) return cachedModel;
  if (fs.existsSync(MODEL_PATH)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(MODEL_PATH, 'utf8')) as TrainedModelArtifact;
      if (parsed && Array.isArray(parsed.weights) && parsed.weights.length === ML_CLASSES.length) {
        cachedModel = parsed;
        return parsed;
      }
    } catch {
      // Retrain cleanly if artifact is unreadable
    }
  }
  return trainAndSaveModel();
}

export interface MLScaleConfig {
  ia1_max?: number;
  ia2_max?: number;
  quiz_max?: number;
  assignment_max?: number;
  topic_test_max?: number;
  missing_value_strategy?: 'reject' | 'mean_impute' | 'zero';
  assessment_schema_mode?: 'standard' | 'custom';
}

export interface MLValidationResult {
  valid: boolean;
  retrainingRequired: boolean;
  error?: string;
  warnings: string[];
  normalizedInput?: {
    IA1: number;
    IA2: number;
    Quiz: number;
    Assignment: number;
    Topic_Test: number;
  };
}

export function validateAndPreprocessMLFeatures(
  rawInput: {
    IA1?: unknown;
    IA2?: unknown;
    Quiz?: unknown;
    Assignment?: unknown;
    Topic_Test?: unknown;
  },
  scaleCfg?: MLScaleConfig
): MLValidationResult {
  const warnings: string[] = [];

  if (scaleCfg?.assessment_schema_mode === 'custom') {
    return {
      valid: false,
      retrainingRequired: true,
      error: 'Incompatible assessment structure: institution uses custom assessment features outside [IA1, IA2, Quiz, Assignment, Topic_Test]. Model retraining is required before running ML classification.',
      warnings,
    };
  }

  const maxScales = {
    IA1: Number(scaleCfg?.ia1_max ?? 100),
    IA2: Number(scaleCfg?.ia2_max ?? 100),
    Quiz: Number(scaleCfg?.quiz_max ?? 100),
    Assignment: Number(scaleCfg?.assignment_max ?? 100),
    Topic_Test: Number(scaleCfg?.topic_test_max ?? 100),
  };

  for (const [k, maxVal] of Object.entries(maxScales)) {
    if (!Number.isFinite(maxVal) || maxVal <= 0) {
      return {
        valid: false,
        retrainingRequired: true,
        error: `Invalid mark scale configured for ${k} (max=${maxVal}). Max marks must be a positive number.`,
        warnings,
      };
    }
    if (maxVal !== 100) {
      warnings.push(`${k} rescaled from 0-${maxVal} to 0-100 training scale.`);
    }
  }

  const strategy = scaleCfg?.missing_value_strategy ?? 'reject';
  const rawEntries: Record<MLFeatureName, unknown> = {
    IA1: rawInput.IA1,
    IA2: rawInput.IA2,
    Quiz: rawInput.Quiz,
    Assignment: rawInput.Assignment,
    Topic_Test: rawInput.Topic_Test,
  };

  const parsed: Partial<Record<MLFeatureName, number>> = {};
  const missingFeatures: MLFeatureName[] = [];

  for (const feat of ML_FEATURES) {
    const val = rawEntries[feat];
    if (val === undefined || val === null || String(val).trim() === '') {
      missingFeatures.push(feat);
      continue;
    }
    const num = Number(val);
    if (!Number.isFinite(num)) {
      return {
        valid: false,
        retrainingRequired: false,
        error: `Invalid non-numeric value for ${feat}: "${String(val)}".`,
        warnings,
      };
    }
    const maxAllowed = maxScales[feat];
    if (num < 0 || num > maxAllowed) {
      return {
        valid: false,
        retrainingRequired: false,
        error: `Mark out of range for ${feat}: ${num} is outside configured scale [0, ${maxAllowed}].`,
        warnings,
      };
    }
    parsed[feat] = Number(((num / maxAllowed) * 100).toFixed(2));
  }

  if (missingFeatures.length > 0) {
    if (strategy === 'reject') {
      return {
        valid: false,
        retrainingRequired: false,
        error: `Missing required ML feature(s): ${missingFeatures.join(', ')}. Configure missing-value handling or supply all 5 assessment scores.`,
        warnings,
      };
    }
    const presentVals = Object.values(parsed).filter((v): v is number => typeof v === 'number');
    if (strategy === 'mean_impute' && presentVals.length === 0) {
      return {
        valid: false,
        retrainingRequired: false,
        error: 'All 5 ML features are missing; cannot impute mean.',
        warnings,
      };
    }
    const fillVal = strategy === 'mean_impute'
      ? Number((presentVals.reduce((s, v) => s + v, 0) / presentVals.length).toFixed(2))
      : 0;
    for (const feat of missingFeatures) {
      parsed[feat] = fillVal;
    }
    warnings.push(`Applied ${strategy === 'mean_impute' ? 'row-mean imputation' : 'zero fill'} for missing feature(s): ${missingFeatures.join(', ')}.`);
  }

  return {
    valid: true,
    retrainingRequired: false,
    warnings,
    normalizedInput: {
      IA1: parsed.IA1!,
      IA2: parsed.IA2!,
      Quiz: parsed.Quiz!,
      Assignment: parsed.Assignment!,
      Topic_Test: parsed.Topic_Test!,
    },
  };
}

export function predictLocalML(
  input: {
    IA1: number;
    IA2: number;
    Quiz: number;
    Assignment: number;
    Topic_Test: number;
  },
  scaleCfg?: MLScaleConfig
): MLPredictionResult {
  const validation = validateAndPreprocessMLFeatures(input, scaleCfg);
  if (!validation.valid || !validation.normalizedInput) {
    throw new Error(validation.error || 'Incompatible ML feature input.');
  }

  const norm = validation.normalizedInput;
  const model = getTrainedModel();
  const rawVec = [norm.IA1, norm.IA2, norm.Quiz, norm.Assignment, norm.Topic_Test];
  const z = rawVec.map((v, f) => (v - model.means[f]) / model.stds[f]);

  const logits = model.weights.map((wRow, c) =>
    wRow.reduce((sum, w, f) => sum + w * z[f], model.biases[c])
  );
  const probs = softmax(logits);

  let bestIdx = 0;
  for (let c = 1; c < probs.length; c++) {
    if (probs[c] > probs[bestIdx]) bestIdx = c;
  }

  const predictedCategory = model.classes[bestIdx];
  const probabilities = {
    Excellent: Number(probs[0].toFixed(4)),
    Good: Number(probs[1].toFixed(4)),
    Average: Number(probs[2].toFixed(4)),
    'Needs Improvement': Number(probs[3].toFixed(4)),
  };

  const featureContributions = ML_FEATURES.map((feat, f) => ({
    feature: feat,
    value: Number(rawVec[f].toFixed(1)),
    contribution: Number((model.weights[bestIdx][f] * z[f]).toFixed(3)),
  }));

  return {
    predicted_category: predictedCategory,
    confidence: Number(probs[bestIdx].toFixed(4)),
    probabilities,
    feature_contributions: featureContributions,
    model_source: `${model.model_type} (learnpredict_model.json)`,
    features_used: {
      IA1: Number(norm.IA1.toFixed(1)),
      IA2: Number(norm.IA2.toFixed(1)),
      Quiz: Number(norm.Quiz.toFixed(1)),
      Assignment: Number(norm.Assignment.toFixed(1)),
      Topic_Test: Number(norm.Topic_Test.toFixed(1)),
    },
  };
}

export function predictLocalMLSafe(
  input: {
    IA1: number;
    IA2: number;
    Quiz: number;
    Assignment: number;
    Topic_Test: number;
  },
  scaleCfg?: MLScaleConfig
): MLPredictionResult | null {
  try {
    return predictLocalML(input, scaleCfg);
  } catch {
    return null;
  }
}

export async function predictWithOptionalFastAPI(
  input: {
    IA1: number;
    IA2: number;
    Quiz: number;
    Assignment: number;
    Topic_Test: number;
  },
  scaleCfg?: MLScaleConfig
): Promise<MLPredictionResult> {
  const validation = validateAndPreprocessMLFeatures(input, scaleCfg);
  if (!validation.valid || !validation.normalizedInput) {
    throw new Error(validation.error || 'Incompatible ML feature input.');
  }
  const norm = validation.normalizedInput;

  const fastApiUrl = process.env.FASTAPI_ML_URL?.trim();
  if (fastApiUrl) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 2000);
      const res = await fetch(`${fastApiUrl.replace(/\/$/, '')}/predict`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(norm),
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (res.ok) {
        const data = (await res.json()) as {
          predicted_category: MLPerformanceCategory;
          confidence: number;
          probabilities: Record<MLPerformanceCategory, number>;
          model_source?: string;
        };
        const localFallback = predictLocalML(norm);
        return {
          ...localFallback,
          predicted_category: data.predicted_category,
          confidence: data.confidence,
          probabilities: data.probabilities,
          model_source: data.model_source || 'External FastAPI ML Service',
        };
      }
    } catch {
      // Fallback to local trained artifact if external FastAPI service is offline
    }
  }
  return predictLocalML(norm);
}
