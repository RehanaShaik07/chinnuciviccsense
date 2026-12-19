import React, { useState, useEffect, useCallback } from 'react';
import axios from 'axios';
import { API_URL } from '../config';

const RISK_STYLE = {
  critical: { bg: '#fee2e2', color: '#b91c1c', border: '#fca5a5' },
  high: { bg: '#ffedd5', color: '#c2410c', border: '#fdba74' },
  medium: { bg: '#fef3c7', color: '#b45309', border: '#fcd34d' },
  low: { bg: '#dcfce7', color: '#15803d', border: '#86efac' }
};

export default function PredictiveAnalyticsPanel({ issues = [], token = '' }) {
  const [forecast, setForecast] = useState(null);
  const [loading, setLoading] = useState(false);
  const [season, setSeason] = useState('monsoon');
  const [rainfallMm, setRainfallMm] = useState(140);
  const [densityFactor, setDensityFactor] = useState(1.2);
  const [sourceLabel, setSourceLabel] = useState('');

  const computeLocalForecast = useCallback((items, s, rain, density) => {
    const classes = ['pothole', 'garbage', 'streetlight', 'water_leak', 'open_drain', 'road_crack', 'damaged_road'];
    const weatherMult = {
      pothole: 1 + Math.min(0.85, rain / 180),
      open_drain: 1 + Math.min(0.95, rain / 150),
      damaged_road: 1 + Math.min(0.7, rain / 200),
      road_crack: 1 + Math.min(0.45, rain / 240),
      water_leak: 1 + (s === 'summer' ? 0.35 : 0.15),
      garbage: 1 + (s === 'summer' || s === 'monsoon' ? 0.3 : 0.08),
      streetlight: 1 + (s === 'monsoon' || s === 'winter' ? 0.38 : 0.1)
    };
    const counts = {};
    const zones = {};
    classes.forEach((c) => { counts[c] = 0; });
    items.forEach((item) => {
      const t = String(item.issueType || 'other').toLowerCase();
      if (counts[t] != null) counts[t] += 1;
      const z = item.location?.area || item.location?.city || '';
      if (z && z.toLowerCase() !== 'unknown') zones[z] = (zones[z] || 0) + 1;
    });
    const totalHist = Object.values(counts).reduce((a, b) => a + b, 0);
    let total7d = 0;
    let total30d = 0;
    const byCategory = classes.map((cls) => {
      const hist = counts[cls] || 0;
      const base = totalHist > 0 ? hist / 30 : 0.4;
      const mult = (weatherMult[cls] || 1) * density;
      const p7 = Math.max(hist > 0 || totalHist === 0 ? 1 : 0, Math.round(base * 7 * mult));
      const p30 = Math.max(hist > 0 || totalHist === 0 ? 1 : 0, Math.round(base * 30 * mult));
      total7d += p7;
      total30d += p30;
      const riskScore = Math.min(99, Math.round(35 + (hist / Math.max(totalHist, 1)) * 45 + (mult - 1) * 35));
      const riskLevel = riskScore >= 78 ? 'critical' : riskScore >= 60 ? 'high' : riskScore >= 42 ? 'medium' : 'low';
      return {
        issueType: cls,
        label: cls.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase()),
        historicalCount: hist,
        predicted7Days: p7,
        predicted30Days: p30,
        weatherMultiplier: Number((weatherMult[cls] || 1).toFixed(2)),
        riskScore,
        riskLevel
      };
    }).sort((a, b) => b.predicted30Days - a.predicted30Days);

    const zoneHotspots = Object.entries(zones)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([zone, cnt]) => {
        const z30 = Math.max(1, Math.round((cnt / 30) * 30 * density * (1 + Math.min(0.45, rain / 300))));
        return {
          zone,
          historicalCount: cnt,
          predicted30Days: z30,
          riskLevel: z30 >= 8 ? 'high' : z30 >= 4 ? 'medium' : 'low'
        };
      });

    return {
      modelUsed: 'Client Predictive Engine (Local Forecast)',
      summary: {
        predictedNext7Days: total7d,
        predictedNext30Days: total30d,
        topRiskCategory: byCategory[0]?.issueType || 'pothole',
        confidenceScore: Number(Math.min(94, 62 + Math.log1p(totalHist) * 6).toFixed(1))
      },
      byCategory,
      zoneHotspots,
      recommendations: [
        byCategory[0] ? `Pre-allocate crews for ${byCategory[0].label} (projected ${byCategory[0].predicted30Days} issues in 30 days).` : 'Continue weekly inspections.',
        rain >= 80 ? `High rainfall (${rain} mm, ${s}): proactively inspect open drains and pothole-prone corridors.` : `Dry/moderate ${s} conditions: schedule preventive road patching.`,
        zoneHotspots[0] ? `Focus maintenance audits in ${zoneHotspots[0].zone} (${zoneHotspots[0].predicted30Days} forecasted cases/30d).` : 'Keep monitoring incoming citizen reports.'
      ]
    };
  }, []);

  const fetchForecast = useCallback(async () => {
    setLoading(true);
    try {
      const headers = token ? { Authorization: `Bearer ${token}` } : {};
      const res = await axios.post(
        `${API_URL}/ai/predict`,
        {
          issues: issues.map((i) => ({ issueType: i.issueType, location: i.location, priority: i.priority, status: i.status })),
          weather: { season, rainfallMm: Number(rainfallMm) },
          demographics: { densityFactor: Number(densityFactor) },
          windowDays: 30
        },
        { headers, timeout: 4500 }
      );
      if (res.data?.success) {
        setForecast(res.data);
        setSourceLabel(res.data.proxiedViaFlask ? 'Flask ML AI Server' : 'Node AI Engine');
        setLoading(false);
        return;
      }
    } catch {
      // Fall back to local prediction model
    }
    setForecast(computeLocalForecast(issues, season, Number(rainfallMm), Number(densityFactor)));
    setSourceLabel('Local Predictive Engine');
    setLoading(false);
  }, [issues, token, season, rainfallMm, densityFactor, computeLocalForecast]);

  useEffect(() => {
    fetchForecast();
  }, [fetchForecast]);

  if (!forecast) return null;

  return (
    <section className="pbi-panel" style={{ marginTop: '20px' }}>
      <div className="pbi-panel-head" style={{ flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h2 className="pbi-panel-title">🔮 ML Predictive Analytics & Maintenance Forecast</h2>
          <p className="pbi-panel-sub">
            Forecasts future civic issues from complaint history, weather/rainfall, and urban density · Engine: <strong>{sourceLabel}</strong>
          </p>
        </div>
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
          <label style={{ fontSize: '12px', fontWeight: 600 }}>
            Season:{' '}
            <select value={season} onChange={(e) => setSeason(e.target.value)} style={{ padding: '4px 8px', borderRadius: '6px' }}>
              <option value="monsoon">Monsoon</option>
              <option value="summer">Summer</option>
              <option value="winter">Winter</option>
            </select>
          </label>
          <label style={{ fontSize: '12px', fontWeight: 600 }}>
            Rainfall: {rainfallMm}mm{' '}
            <input
              type="range"
              min="0"
              max="250"
              step="10"
              value={rainfallMm}
              onChange={(e) => setRainfallMm(Number(e.target.value))}
              style={{ width: '90px', verticalAlign: 'middle' }}
            />
          </label>
          <label style={{ fontSize: '12px', fontWeight: 600 }}>
            Density: {densityFactor.toFixed(2)}x{' '}
            <input
              type="range"
              min="0.8"
              max="1.8"
              step="0.05"
              value={densityFactor}
              onChange={(e) => setDensityFactor(Number(e.target.value))}
              style={{ width: '80px', verticalAlign: 'middle' }}
            />
          </label>
          <button
            type="button"
            onClick={fetchForecast}
            disabled={loading}
            style={{
              padding: '6px 12px',
              borderRadius: '6px',
              border: 'none',
              background: '#0ea5e9',
              color: '#fff',
              fontWeight: 700,
              cursor: 'pointer'
            }}
          >
            {loading ? 'Forecasting…' : '↻ Recalculate'}
          </button>
        </div>
      </div>

      {/* Forecast KPI row */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '12px', margin: '14px 0' }}>
        <div style={{ padding: '14px', borderRadius: '10px', background: 'rgba(14,165,233,0.12)', border: '1px solid rgba(14,165,233,0.3)' }}>
          <div style={{ fontSize: '11px', textTransform: 'uppercase', opacity: 0.75, fontWeight: 700 }}>Projected Next 7 Days</div>
          <div style={{ fontSize: '26px', fontWeight: 800, color: '#0ea5e9' }}>{forecast.summary?.predictedNext7Days}</div>
        </div>
        <div style={{ padding: '14px', borderRadius: '10px', background: 'rgba(249,115,22,0.12)', border: '1px solid rgba(249,115,22,0.3)' }}>
          <div style={{ fontSize: '11px', textTransform: 'uppercase', opacity: 0.75, fontWeight: 700 }}>Projected Next 30 Days</div>
          <div style={{ fontSize: '26px', fontWeight: 800, color: '#f97316' }}>{forecast.summary?.predictedNext30Days}</div>
        </div>
        <div style={{ padding: '14px', borderRadius: '10px', background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.3)' }}>
          <div style={{ fontSize: '11px', textTransform: 'uppercase', opacity: 0.75, fontWeight: 700 }}>Top Risk Category</div>
          <div style={{ fontSize: '20px', fontWeight: 800, color: '#ef4444', marginTop: '4px' }}>
            {String(forecast.summary?.topRiskCategory || 'pothole').replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase())}
          </div>
        </div>
        <div style={{ padding: '14px', borderRadius: '10px', background: 'rgba(16,185,129,0.12)', border: '1px solid rgba(16,185,129,0.3)' }}>
          <div style={{ fontSize: '11px', textTransform: 'uppercase', opacity: 0.75, fontWeight: 700 }}>Model Confidence</div>
          <div style={{ fontSize: '26px', fontWeight: 800, color: '#10b981' }}>{forecast.summary?.confidenceScore}%</div>
        </div>
      </div>

      {/* Category forecast table + Recommendations */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '16px' }}>
        <div style={{ overflowX: 'auto' }}>
          <table className="pbi-table" style={{ width: '100%' }}>
            <thead>
              <tr>
                <th>Issue Category</th>
                <th>Hist.</th>
                <th>7d Forecast</th>
                <th>30d Forecast</th>
                <th>Weather ×</th>
                <th>Risk</th>
              </tr>
            </thead>
            <tbody>
              {(forecast.byCategory || []).map((row) => {
                const st = RISK_STYLE[row.riskLevel] || RISK_STYLE.low;
                return (
                  <tr key={row.issueType}>
                    <td style={{ fontWeight: 700 }}>{row.label}</td>
                    <td>{row.historicalCount}</td>
                    <td>{row.predicted7Days}</td>
                    <td style={{ fontWeight: 800 }}>{row.predicted30Days}</td>
                    <td>{row.weatherMultiplier}×</td>
                    <td>
                      <span
                        style={{
                          padding: '2px 8px',
                          borderRadius: '12px',
                          fontSize: '11px',
                          fontWeight: 800,
                          textTransform: 'uppercase',
                          background: st.bg,
                          color: st.color,
                          border: `1px solid ${st.border}`
                        }}
                      >
                        {row.riskLevel} ({row.riskScore})
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div style={{ padding: '14px', borderRadius: '10px', background: 'rgba(15,23,42,0.06)', border: '1px solid rgba(148,163,184,0.28)' }}>
            <h4 style={{ margin: '0 0 8px 0', fontSize: '14px' }}>📍 Forecasted Zone Hotspots (30d)</h4>
            {(forecast.zoneHotspots || []).length > 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                {forecast.zoneHotspots.map((z) => {
                  const st = RISK_STYLE[z.riskLevel] || RISK_STYLE.low;
                  return (
                    <div key={z.zone} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '13px' }}>
                      <span style={{ fontWeight: 600 }}>{z.zone}</span>
                      <span style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                        <span>{z.predicted30Days} est.</span>
                        <span style={{ padding: '1px 7px', borderRadius: '10px', fontSize: '10px', fontWeight: 800, background: st.bg, color: st.color }}>
                          {z.riskLevel.toUpperCase()}
                        </span>
                      </span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div style={{ fontSize: '12px', opacity: 0.75 }}>Add geocoded reports to populate zone hotspots.</div>
            )}
          </div>

          <div style={{ padding: '14px', borderRadius: '10px', background: 'rgba(16,185,129,0.08)', border: '1px solid rgba(16,185,129,0.28)' }}>
            <h4 style={{ margin: '0 0 8px 0', fontSize: '14px' }}>💡 AI Preventive Maintenance Actions</h4>
            <ul style={{ margin: 0, paddingLeft: '18px', fontSize: '13px', lineHeight: 1.5 }}>
              {(forecast.recommendations || []).map((rec, idx) => (
                <li key={idx}>{rec}</li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}
