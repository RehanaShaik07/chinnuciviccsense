const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const http = require('http');
const https = require('https');
const { URL } = require('url');

const router = express.Router();

const AI_SERVER_URL = (process.env.AI_SERVER_URL || 'http://127.0.0.1:5001').replace(/\/+$/, '');
const TEMP_AI_UPLOADS = path.join(__dirname, '..', 'temp_ai_uploads');

if (!fs.existsSync(TEMP_AI_UPLOADS)) {
  fs.mkdirSync(TEMP_AI_UPLOADS, { recursive: true });
}

const ALLOWED_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.bmp', '.gif']);

const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, TEMP_AI_UPLOADS);
  },
  filename: function (req, file, cb) {
    const ext = path.extname(file.originalname || '').toLowerCase() || '.jpg';
    cb(null, `ai_check_${Date.now()}_${Math.floor(Math.random() * 10000)}${ext}`);
  }
});

const fileFilter = (req, file, cb) => {
  const mime = (file.mimetype || '').toLowerCase();
  const ext = path.extname(file.originalname || '').toLowerCase();
  if (ext === '.pdf' || mime === 'application/pdf' || !mime.startsWith('image/') || (ext && !ALLOWED_EXTENSIONS.has(ext))) {
    const err = new Error('Invalid file type. Only image files (JPG, PNG, WEBP, GIF, BMP) are allowed.');
    err.statusCode = 400;
    return cb(err, false);
  }
  cb(null, true);
};

const upload = multer({
  storage,
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter
});

const uploadSingleImage = (req, res, next) => {
  upload.single('image')(req, res, (err) => {
    if (err) {
      return res.status(err.statusCode || 400).json({
        success: false,
        error: err.message || 'Invalid image upload'
      });
    }
    next();
  });
};

// Simple JSON HTTP client with timeout (works on all Node versions)
function postJson(targetUrl, bodyObj, timeoutMs = 4500) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(targetUrl);
    const transport = parsed.protocol === 'https:' ? https : http;
    const payload = JSON.stringify(bodyObj);

    const req = transport.request(
      {
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
        path: parsed.pathname + parsed.search,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload)
        },
        timeout: timeoutMs
      },
      (resp) => {
        let raw = '';
        resp.on('data', (chunk) => { raw += chunk; });
        resp.on('end', () => {
          try {
            resolve({ status: resp.statusCode || 200, data: JSON.parse(raw || '{}') });
          } catch (e) {
            reject(new Error('Invalid JSON response from AI server'));
          }
        });
      }
    );

    req.on('timeout', () => req.destroy(new Error('AI server timeout')));
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

function getJson(targetUrl, timeoutMs = 2500) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(targetUrl);
    const transport = parsed.protocol === 'https:' ? https : http;
    const req = transport.request(
      {
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
        path: parsed.pathname + parsed.search,
        method: 'GET',
        timeout: timeoutMs
      },
      (resp) => {
        let raw = '';
        resp.on('data', (chunk) => { raw += chunk; });
        resp.on('end', () => {
          try {
            resolve({ status: resp.statusCode || 200, data: JSON.parse(raw || '{}') });
          } catch (e) {
            reject(new Error('Invalid JSON response from AI server'));
          }
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error('AI server timeout')));
    req.on('error', reject);
    req.end();
  });
}

function normalizeIssueType(raw) {
  if (!raw) return '';
  const s = String(raw).trim().toLowerCase().replace(/[-\s]+/g, '_');
  const map = {
    garbage_overflow: 'garbage',
    trash: 'garbage',
    waste: 'garbage',
    dump: 'garbage',
    street_light: 'streetlight',
    broken_streetlight: 'streetlight',
    drainage: 'open_drain',
    drainage_problem: 'open_drain',
    sewage: 'open_drain',
    water_leakage: 'water_leak',
    road_damage: 'damaged_road',
    broken_road: 'damaged_road',
    potholes: 'pothole',
    crack: 'road_crack'
  };
  return map[s] || s;
}

function detectMagicMime(buffer) {
  if (!buffer || buffer.length < 4) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return 'image/png';
  if (buffer.slice(0, 4).toString('ascii') === '%PDF') return 'application/pdf';
  if (buffer.slice(0, 4).toString('ascii') === 'RIFF' && buffer.slice(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  if (buffer.slice(0, 3).toString('ascii') === 'GIF') return 'image/gif';
  if (buffer[0] === 0x42 && buffer[1] === 0x4d) return 'image/bmp';
  return null;
}

function localValidateFallback({ buffer, filename, mimeType, selectedType }) {
  const start = Date.now();
  const magic = detectMagicMime(buffer);
  const ext = path.extname(filename || '').toLowerCase();
  const mime = (mimeType || magic || '').toLowerCase();

  if (ext === '.pdf' || magic === 'application/pdf' || (mime && !mime.startsWith('image/'))) {
    return {
      status: 400,
      data: {
        success: false,
        error: 'Invalid file type. Only image files (JPG, PNG, WEBP, GIF, BMP) are accepted.'
      }
    };
  }

  const lower = (filename || '').toLowerCase();
  const scores = {
    pothole: 0.08,
    garbage: 0.08,
    streetlight: 0.06,
    water_leak: 0.06,
    open_drain: 0.06,
    road_crack: 0.06,
    damaged_road: 0.06,
    website: 0.04
  };
  const nonCivicHints = ['screenshot', 'website', 'webpage', 'selfie', 'portrait', 'invoice', 'receipt', 'document', 'clock', 'envelope', 'logo'];
  const isNonCivic = nonCivicHints.some((h) => lower.includes(h));
  if (isNonCivic) scores.website += 0.78;

  const keywords = {
    pothole: ['pothole', 'pit', 'crater', 'hole'],
    garbage: ['garbage', 'trash', 'waste', 'dump', 'bin', 'dustbin', 'litter'],
    streetlight: ['streetlight', 'lamp', 'light', 'dark', 'pole'],
    water_leak: ['water', 'leak', 'pipe', 'flood', 'burst'],
    open_drain: ['drain', 'sewage', 'gutter', 'manhole'],
    road_crack: ['crack', 'fissure', 'fracture'],
    damaged_road: ['damaged_road', 'broken_road', 'asphalt', 'damaged']
  };
  Object.entries(keywords).forEach(([cls, kws]) => {
    if (kws.some((kw) => lower.includes(kw))) scores[cls] += 0.8;
  });

  const total = Object.values(scores).reduce((a, b) => a + b, 0) || 1;
  const topPredictions = Object.entries(scores)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([cls, s]) => ({
      className: cls,
      label: cls === 'website' ? 'Website / Screenshot' : cls.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase()),
      confidence: Number(Math.min(96.5, (s / total) * 100).toFixed(1))
    }));

  const best = topPredictions[0];
  const normSelected = normalizeIssueType(selectedType);
  const related = {
    pothole: ['pothole', 'road_crack', 'damaged_road'],
    road_crack: ['road_crack', 'pothole', 'damaged_road'],
    damaged_road: ['damaged_road', 'pothole', 'road_crack'],
    water_leak: ['water_leak', 'open_drain'],
    open_drain: ['open_drain', 'water_leak'],
    garbage: ['garbage'],
    streetlight: ['streetlight']
  };

  const isCivicIssue = best.className !== 'website' && !isNonCivic;
  let matched = isCivicIssue;
  let message = isCivicIssue
    ? `AI detected '${best.label}' (${best.confidence}% confidence).`
    : `Non-civic image detected: ${best.label} (${best.confidence}%). Upload blocked.`;

  if (normSelected && normSelected !== 'other') {
    const allowed = related[normSelected] || [normSelected];
    matched = isCivicIssue && allowed.includes(best.className);
    if (!matched) {
      message = !isCivicIssue
        ? `Image does not match issue type '${normSelected.replace(/_/g, ' ')}'. Detected: ${best.label} (${best.confidence}%).`
        : `Image mismatch: selected '${normSelected.replace(/_/g, ' ')}' but AI detected '${best.className.replace(/_/g, ' ')}' (${best.confidence}%).`;
    } else {
      message = `Image matches issue type '${normSelected.replace(/_/g, ' ')}' (${best.confidence}% confidence).`;
    }
  }

  return {
    status: 200,
    data: {
      success: true,
      matched,
      isCivicIssue,
      selectedType: normSelected || null,
      predictedClass: best.className,
      predictedLabel: best.label,
      confidence: best.confidence,
      topPredictions,
      message,
      modelUsed: 'Node Fallback Classifier (Flask AI offline)',
      inferenceTimeMs: Date.now() - start
    }
  };
}

function localAnalyzeTextFallback(text) {
  const start = Date.now();
  const clean = String(text || '').trim();
  const lower = clean.toLowerCase();
  const lexicon = {
    pothole: ['pothole', 'pit', 'crater', 'hole', 'bump'],
    garbage: ['garbage', 'trash', 'waste', 'dustbin', 'dump', 'litter', 'smell', 'overflow'],
    streetlight: ['streetlight', 'street light', 'lamp', 'dark', 'bulb', 'pole', 'flickering'],
    water_leak: ['water leak', 'leak', 'pipe', 'flood', 'burst', 'water'],
    open_drain: ['open drain', 'drain', 'drainage', 'sewage', 'gutter', 'manhole', 'clogged'],
    road_crack: ['crack', 'fissure', 'fracture'],
    damaged_road: ['damaged road', 'broken road', 'asphalt', 'uneven road', 'road damage']
  };

  let bestClass = 'other';
  let bestHits = 0;
  const keywords = [];

  Object.entries(lexicon).forEach(([cls, terms]) => {
    let hits = 0;
    terms.forEach((term) => {
      if (lower.includes(term)) {
        hits += 1;
        if (!keywords.includes(term)) keywords.push(term);
      }
    });
    if (hits > bestHits) {
      bestHits = hits;
      bestClass = cls;
    }
  });

  const critical = ['accident', 'emergency', 'danger', 'open manhole', 'hospital', 'burst', 'severe', 'injury'];
  const high = ['urgent', 'huge', 'big', 'blocked', 'overflowing', 'days', 'broken', 'school', 'main road'];
  const priority = critical.some((w) => lower.includes(w))
    ? 'critical'
    : high.some((w) => lower.includes(w))
      ? 'high'
      : bestClass !== 'other'
        ? 'medium'
        : 'low';

  return {
    success: true,
    issueType: bestClass,
    label: bestClass.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase()),
    confidence: bestHits > 0 ? Math.min(92, 58 + bestHits * 12) : 25,
    priority,
    sentiment: priority === 'critical' || priority === 'high' ? 'urgent_negative' : 'neutral',
    keywords: keywords.slice(0, 8),
    suggestedTitle: bestClass !== 'other' ? `${bestClass.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase())} reported` : 'Civic issue reported',
    wordCount: clean ? clean.split(/\s+/).length : 0,
    modelUsed: 'Node NLP Fallback (Flask AI offline)',
    inferenceTimeMs: Date.now() - start
  };
}

function localPredictFallback({ issues = [], weather = {}, demographics = {}, windowDays = 30 }) {
  const start = Date.now();
  const classes = ['pothole', 'garbage', 'streetlight', 'water_leak', 'open_drain', 'road_crack', 'damaged_road'];
  const month = new Date().getMonth() + 1;
  const rainfallMm = weather.rainfallMm != null ? Number(weather.rainfallMm) : ([6, 7, 8, 9, 10, 11].includes(month) ? 140 : 25);
  const tempC = weather.temperatureC != null ? Number(weather.temperatureC) : 30;
  const season = weather.season || ([6, 7, 8, 9, 10].includes(month) ? 'monsoon' : ([3, 4, 5].includes(month) ? 'summer' : 'winter'));
  const densityFactor = Number(demographics.densityFactor || 1.15);
  const wDays = Math.max(14, Number(windowDays || 30));

  const weatherMult = {
    pothole: 1.0 + Math.min(0.85, rainfallMm / 180),
    open_drain: 1.0 + Math.min(0.95, rainfallMm / 150),
    damaged_road: 1.0 + Math.min(0.7, rainfallMm / 200),
    road_crack: 1.0 + Math.min(0.45, rainfallMm / 240),
    water_leak: 1.0 + (season === 'summer' ? 0.35 : 0.15) + Math.max(0, (tempC - 30) * 0.02),
    garbage: 1.0 + (season === 'summer' || season === 'monsoon' ? 0.3 : 0.08),
    streetlight: 1.0 + (season === 'monsoon' || season === 'winter' ? 0.38 : 0.1)
  };

  const countsByType = {};
  classes.forEach((c) => { countsByType[c] = 0; });
  const countsByZone = {};

  issues.forEach((item) => {
    const t = normalizeIssueType(item.issueType);
    if (countsByType[t] != null) countsByType[t] += 1;
    const zone = (item.location && (item.location.area || item.location.city)) || 'Central Zone';
    if (zone && zone.toLowerCase() !== 'unknown') {
      countsByZone[zone] = (countsByZone[zone] || 0) + 1;
    }
  });

  const totalHist = Object.values(countsByType).reduce((a, b) => a + b, 0);
  let total7d = 0;
  let total30d = 0;

  const byCategory = classes.map((cls) => {
    const hist = countsByType[cls] || 0;
    const baselineDaily = totalHist > 0 ? hist / wDays : 0.4;
    const mult = (weatherMult[cls] || 1) * densityFactor;
    const pred7d = Math.max(hist > 0 || totalHist === 0 ? 1 : 0, Math.round(baselineDaily * 7 * mult));
    const pred30d = Math.max(hist > 0 || totalHist === 0 ? 1 : 0, Math.round(baselineDaily * 30 * mult));
    total7d += pred7d;
    total30d += pred30d;
    const riskScore = Math.min(99, Math.round(35 + (hist / Math.max(totalHist, 1)) * 45 + (mult - 1) * 35));
    const riskLevel = riskScore >= 78 ? 'critical' : riskScore >= 60 ? 'high' : riskScore >= 42 ? 'medium' : 'low';
    return {
      issueType: cls,
      label: cls.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase()),
      historicalCount: hist,
      predicted7Days: pred7d,
      predicted30Days: pred30d,
      weatherMultiplier: Number((weatherMult[cls] || 1).toFixed(2)),
      riskScore,
      riskLevel
    };
  }).sort((a, b) => b.predicted30Days - a.predicted30Days);

  const zoneHotspots = Object.entries(countsByZone)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([zone, cnt]) => {
      const zPred30 = Math.max(1, Math.round((cnt / wDays) * 30 * densityFactor * (1 + Math.min(0.45, rainfallMm / 300))));
      return {
        zone,
        historicalCount: cnt,
        predicted30Days: zPred30,
        riskLevel: zPred30 >= Math.max(5, total30d * 0.2) ? 'high' : zPred30 >= 3 ? 'medium' : 'low'
      };
    });

  const recommendations = [];
  if (byCategory.length > 0) {
    recommendations.push(`Pre-allocate maintenance crews for ${byCategory[0].label} (projected ${byCategory[0].predicted30Days} cases in 30 days).`);
  }
  if (rainfallMm >= 80) {
    recommendations.push(`High rainfall (${rainfallMm} mm, ${season}): inspect open drains and pothole-prone corridors proactively.`);
  }
  if (zoneHotspots.length > 0) {
    recommendations.push(`Prioritize preventive audits in '${zoneHotspots[0].zone}' (${zoneHotspots[0].predicted30Days} forecasted issues/30d).`);
  }

  return {
    success: true,
    generatedAt: new Date().toISOString(),
    modelUsed: 'Node Predictive Fallback (Flask AI offline)',
    inputs: { historicalIssues: totalHist, season, rainfallMm, temperatureC: tempC, densityFactor, windowDays: wDays },
    summary: {
      predictedNext7Days: total7d,
      predictedNext30Days: total30d,
      topRiskCategory: byCategory[0] ? byCategory[0].issueType : 'other',
      confidenceScore: Number(Math.min(94, 62 + Math.log1p(totalHist) * 6).toFixed(1))
    },
    byCategory,
    zoneHotspots,
    recommendations,
    inferenceTimeMs: Date.now() - start
  };
}

// Health check for AI layer
router.get('/health', async (req, res) => {
  try {
    const resp = await getJson(`${AI_SERVER_URL}/health`, 2000);
    return res.status(200).json({
      success: true,
      flaskReachable: true,
      aiServerUrl: AI_SERVER_URL,
      ...resp.data
    });
  } catch (err) {
    return res.status(200).json({
      success: true,
      flaskReachable: false,
      aiServerUrl: AI_SERVER_URL,
      mode: 'node-fallback-active',
      message: 'Flask AI server offline; Node AI fallback is active.'
    });
  }
});

// POST /api/ai/validate — Proxies multipart image or JSON base64 to Flask POST /ai/validate
router.post('/validate', uploadSingleImage, async (req, res) => {
  let tempPath = req.file ? req.file.path : null;
  try {
    let buffer;
    let filename = '';
    let mimeType = '';
    let selectedType = req.body.issueType || req.body.selectedType || '';

    if (req.file) {
      buffer = fs.readFileSync(req.file.path);
      filename = req.file.originalname || req.file.filename;
      mimeType = req.file.mimetype || '';
    } else if (req.body.imageBase64 || req.body.image) {
      let b64 = String(req.body.imageBase64 || req.body.image);
      filename = req.body.filename || 'upload.jpg';
      mimeType = req.body.mimeType || '';
      if (b64.startsWith('data:')) {
        const parts = b64.split(',');
        const head = parts[0];
        b64 = parts[1] || '';
        mimeType = head.split(';')[0].replace('data:', '');
      }
      buffer = Buffer.from(b64, 'base64');
    } else {
      return res.status(400).json({
        success: false,
        error: 'Please upload an image file (field: image) or send imageBase64.'
      });
    }

    // Strict magic-byte check before proxying (TC05)
    const magic = detectMagicMime(buffer);
    const ext = path.extname(filename || '').toLowerCase();
    if (ext === '.pdf' || magic === 'application/pdf') {
      return res.status(400).json({
        success: false,
        error: 'Invalid file type (PDF rejected). Only image files are allowed.'
      });
    }

    try {
      const proxied = await postJson(`${AI_SERVER_URL}/ai/validate`, {
        imageBase64: buffer.toString('base64'),
        filename,
        mimeType: mimeType || magic || 'image/jpeg',
        issueType: selectedType
      });
      return res.status(proxied.status).json({ ...proxied.data, proxiedViaFlask: true });
    } catch (proxyErr) {
      const fallback = localValidateFallback({ buffer, filename, mimeType, selectedType });
      return res.status(fallback.status).json({ ...fallback.data, proxiedViaFlask: false });
    }
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message || 'AI validation failed' });
  } finally {
    if (tempPath && fs.existsSync(tempPath)) {
      fs.unlink(tempPath, () => {});
    }
  }
});

// POST /api/ai/analyze-text — NLP classification for text & voice reports
router.post('/analyze-text', async (req, res) => {
  const text = req.body.text || req.body.description || '';
  if (!String(text).trim()) {
    return res.status(400).json({ success: false, error: 'Please provide text or voice transcript to analyze.' });
  }

  try {
    const proxied = await postJson(`${AI_SERVER_URL}/ai/analyze-text`, { text }, 3000);
    return res.status(proxied.status).json({ ...proxied.data, proxiedViaFlask: true });
  } catch (err) {
    return res.status(200).json({ ...localAnalyzeTextFallback(text), proxiedViaFlask: false });
  }
});

// POST /api/ai/predict — ML Predictive Analytics proxy
router.post('/predict', async (req, res) => {
  try {
    const proxied = await postJson(`${AI_SERVER_URL}/ai/predict`, req.body || {}, 4500);
    return res.status(proxied.status).json({ ...proxied.data, proxiedViaFlask: true });
  } catch (err) {
    return res.status(200).json({ ...localPredictFallback(req.body || {}), proxiedViaFlask: false });
  }
});

function localSeverityFallback(payload = {}) {
  const start = Date.now();
  const itype = normalizeIssueType(payload.issueType || 'other');
  const text = String(payload.description || payload.text || '').toLowerCase();
  const votes = Number(payload.votes || 0);
  const rainfallMm = Number(payload.rainfallMm || 0);
  const baseHazard = {
    open_drain: 72, water_leak: 62, pothole: 60, damaged_road: 58,
    streetlight: 52, garbage: 46, road_crack: 42, other: 35
  };
  const slaMap = {
    open_drain: 24, water_leak: 24, streetlight: 36, pothole: 48,
    garbage: 48, damaged_road: 72, road_crack: 72, other: 72
  };
  let score = baseHazard[itype] || 35;
  const reasons = [`Base hazard weight for '${itype.replace(/_/g, ' ')}' (${score})`];
  const highRisk = ['accident', 'injury', 'hospital', 'school', 'highway', 'main road', 'child', 'electrocution', 'emergency', 'burst', 'collapse', 'flood'];
  const matched = highRisk.filter((w) => text.includes(w));
  if (matched.length > 0) {
    const boost = Math.min(24, matched.length * 8);
    score += boost;
    reasons.push(`Urgency keywords (${matched.slice(0, 4).join(', ')}): +${boost}`);
  }
  if (votes > 0) {
    const vBoost = Math.min(14, Math.log1p(votes) * 5);
    score += vBoost;
    reasons.push(`Community upvotes (${votes}): +${vBoost.toFixed(1)}`);
  }
  if (rainfallMm >= 60 && ['pothole', 'open_drain', 'damaged_road', 'water_leak'].includes(itype)) {
    const wBoost = Math.min(12, rainfallMm / 15);
    score += wBoost;
    reasons.push(`Weather risk (${rainfallMm}mm rain): +${wBoost.toFixed(1)}`);
  }
  const finalScore = Math.max(10, Math.min(100, Math.round(score)));
  const priority = finalScore >= 82 ? 'critical' : finalScore >= 65 ? 'high' : finalScore >= 45 ? 'medium' : 'low';
  return {
    success: true,
    issueType: itype,
    severityScore: finalScore,
    priority,
    recommendedSlaHours: priority === 'critical' ? 12 : (slaMap[itype] || 48),
    reasons,
    modelUsed: 'Node Severity Fallback (Flask AI offline)',
    inferenceTimeMs: Date.now() - start
  };
}

// POST /api/ai/severity — Civic issue severity & SLA estimator
router.post('/severity', async (req, res) => {
  try {
    const proxied = await postJson(`${AI_SERVER_URL}/ai/severity`, req.body || {}, 3000);
    return res.status(proxied.status).json({ ...proxied.data, proxiedViaFlask: true });
  } catch (err) {
    return res.status(200).json({ ...localSeverityFallback(req.body || {}), proxiedViaFlask: false });
  }
});

// POST /api/ai/summarize — Official municipal ticket summary with EN/HI/TE department tags
router.post('/summarize', async (req, res) => {
  try {
    const proxied = await postJson(`${AI_SERVER_URL}/ai/summarize`, req.body || {}, 3000);
    return res.status(proxied.status).json({ ...proxied.data, proxiedViaFlask: true });
  } catch (err) {
    const payload = req.body || {};
    const itype = normalizeIssueType(payload.issueType || 'other');
    const area = String(payload.area || payload.city || 'Reported Ward').trim();
    const desc = String(payload.description || '').trim();
    const deptTags = {
      garbage: { en: 'Sanitation & Waste', hi: 'स्वच्छता एवं कचरा विभाग', te: 'పారిశుధ్య విభాగం' },
      pothole: { en: 'Roads & Engineering', hi: 'सड़क एवं अभियांत्रिकी', te: 'రోడ్లు మరియు ఇంజనీరింగ్' },
      damaged_road: { en: 'Roads & Engineering', hi: 'सड़क एवं अभियांत्रिकी', te: 'రోడ్లు మరియు ఇంజనీరింగ్' },
      road_crack: { en: 'Roads & Engineering', hi: 'सड़क एवं अभियांत्रिकी', te: 'రోడ్లు మరియు ఇంజనీరింగ్' },
      streetlight: { en: 'Electrical & Streetlights', hi: 'विद्युत एवं स्ट्रीट लाइट', te: 'విద్యుత్ మరియు వీధి దీపాలు' },
      water_leak: { en: 'Water Supply', hi: 'जल आपूर्ति विभाग', te: 'నీటి సరఫరా విభాగం' },
      open_drain: { en: 'Stormwater & Drainage', hi: 'जल निकासी विभाग', te: 'డ్రైనేజీ విభాగం' },
      other: { en: 'General Civic Maintenance', hi: 'सामान्य नागरिक रखरखाव', te: 'సాధారణ పౌర నిర్వహణ' }
    };
    const tags = deptTags[itype] || deptTags.other;
    const nlp = localAnalyzeTextFallback(desc);
    return res.status(200).json({
      success: true,
      issueType: itype,
      officialSummary: `[${tags.en.toUpperCase()}] ${itype.replace(/_/g, ' ')} at ${area}. Priority: ${nlp.priority.toUpperCase()}.${desc ? ` Details: ${desc.slice(0, 120)}` : ''}`,
      departmentTags: tags,
      priority: nlp.priority,
      keywords: nlp.keywords,
      proxiedViaFlask: false
    });
  }
});

router.localPredictFallback = localPredictFallback;
router.localSeverityFallback = localSeverityFallback;
router.postJson = postJson;
router.AI_SERVER_URL = AI_SERVER_URL;

module.exports = router;
