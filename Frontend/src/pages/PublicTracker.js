import React, { useState, useMemo, useEffect } from 'react';
import axios from 'axios';
import { useNavigate, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { QRCodeCanvas } from 'qrcode.react';
import LanguageSelector from '../components/LanguageSelector';
import { API_URL } from '../config';
import {
  getCategoryMeta,
  mergeWithLocalIssues,
  getCityBenchmarkIssues,
} from '../utils/civicStore';
import {
  buildComplaintTimeline,
  downloadIssueReceiptPDF,
  getIssueRatings,
  rateIssueResolution,
  speakAloud,
} from '../utils/civic20Store';
import '../styles/CivicSense2.css';

function PublicTracker({ mode = 'track' }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const initialToken = new URLSearchParams(location.search).get('token') || '';
  const allIssues = useMemo(() => mergeWithLocalIssues(getCityBenchmarkIssues()), []);
  const [tokenQuery, setTokenQuery] = useState(initialToken || allIssues[0]?.tokenId || '');
  const [ratings, setRatings] = useState(getIssueRatings);
  const [toast, setToast] = useState('');
  const [liveMatched, setLiveMatched] = useState(null);
  const [liveLookupLoading, setLiveLookupLoading] = useState(false);
  const [liveTransparency, setLiveTransparency] = useState(null);

  useEffect(() => {
    axios.get(`${API_URL}/issues/transparency-stats`, { timeout: 5000 })
      .then((res) => {
        if (res.data?.success) setLiveTransparency(res.data.data);
      })
      .catch(() => {});
  }, []);

  const handleLiveLookup = async () => {
    const q = tokenQuery.trim();
    if (!q) return;
    setLiveLookupLoading(true);
    try {
      const res = await axios.get(`${API_URL}/issues/track/${encodeURIComponent(q)}`, { timeout: 5000 });
      if (res.data?.success && res.data.data) {
        setLiveMatched(res.data.data);
        setToast(`✅ Live record loaded for ${res.data.data.tokenId}`);
        setTimeout(() => setToast(''), 3000);
      } else {
        setLiveMatched(null);
      }
    } catch {
      setLiveMatched(null);
      setToast('Checked local records (live DB token not found).');
      setTimeout(() => setToast(''), 3000);
    } finally {
      setLiveLookupLoading(false);
    }
  };

  const matched = useMemo(() => {
    const q = tokenQuery.trim().toLowerCase();
    if (liveMatched && (liveMatched.tokenId || '').toLowerCase() === q) return liveMatched;
    if (!q) return null;
    return allIssues.find(
      (i) => (i.tokenId || '').toLowerCase() === q || (i._id || '').toLowerCase() === q
    );
  }, [allIssues, tokenQuery, liveMatched]);

  const wards = useMemo(() => {
    const map = {};
    allIssues.forEach((i) => {
      const area = i.location?.area || i.location?.city || 'City Ward';
      if (!map[area]) map[area] = { area, total: 0, resolved: 0, votes: 0 };
      map[area].total += 1;
      if (i.status === 'resolved') map[area].resolved += 1;
      map[area].votes += i.votes || 0;
    });
    return Object.values(map).sort((a, b) => b.total - a.total);
  }, [allIssues]);

  const isTransparency = mode === 'transparency' || location.pathname === '/transparency';

  return (
    <div className="cs2-root">
      {toast && <div className="cs2-toast">{toast}</div>}
      <div className="cs2-shell" style={{ maxWidth: 1040 }}>
        <header className="cs2-hero">
          <div>
            <div className="cs2-badge">🏛️ {t('cs2.brand')} — Public Portal</div>
            <h1>{isTransparency ? t('cs2.tracker.transparencyTitle') : t('cs2.tracker.guestTitle')}</h1>
            <p>
              {isTransparency ? t('cs2.tracker.transparencySub') : t('cs2.tracker.guestSub')}
            </p>
          </div>
          <div className="cs2-hero-actions">
            <LanguageSelector dark />
            <button className="cs2-btn cs2-btn-primary" onClick={() => navigate(isTransparency ? '/track' : '/transparency')}>
              {isTransparency ? `🔍 ${t('cs2.nav.tracker')}` : `🏛️ ${t('cs2.nav.transparency')}`}
            </button>
            <button className="cs2-btn cs2-btn-gold" onClick={() => navigate('/civicsense-2')}>🚀 {t('cs2.brand')}</button>
            <button className="cs2-btn" onClick={() => navigate('/login')}>👤 Login</button>
          </div>
        </header>

        {!isTransparency ? (
          <div className="cs2-card">
            <h2 className="cs2-card-title"><span>🎫 Enter Guest Tracking Token Code</span></h2>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 16 }}>
              <input
                className="cs2-input"
                style={{ flex: 1, minWidth: 240 }}
                value={tokenQuery}
                onChange={(e) => setTokenQuery(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') handleLiveLookup(); }}
                placeholder="e.g. CS-GRB-2612-1042"
              />
              <button
                className="cs2-btn cs2-btn-primary"
                onClick={handleLiveLookup}
                disabled={liveLookupLoading || !tokenQuery.trim()}
              >
                {liveLookupLoading ? 'Searching…' : '🔎 Search Live DB'}
              </button>
              {liveTransparency && (
                <div style={{ width: '100%', display: 'flex', gap: 10, flexWrap: 'wrap', fontSize: 12, color: '#cbd5e1', marginTop: 2 }}>
                  <span>🏛️ Live City Totals: <strong>{liveTransparency.total}</strong></span>
                  <span>✅ Resolved: <strong>{liveTransparency.resolved}</strong> ({liveTransparency.resolutionRate}%)</span>
                  {liveTransparency.avgCitizenRating && (
                    <span>⭐ Avg Rating: <strong>{liveTransparency.avgCitizenRating}/5</strong></span>
                  )}
                </div>
              )}
              {matched && (
                <>
                  <button className="cs2-btn cs2-btn-gold" onClick={() => downloadIssueReceiptPDF(matched)}>
                    {t('cs2.tracker.pdfReceipt')}
                  </button>
                  <button
                    className="cs2-btn cs2-btn-primary"
                    onClick={() => speakAloud(`Token ${matched.tokenId}. ${t(`cs2.categories.${matched.issueType}`, getCategoryMeta(matched.issueType).label)}. ${matched.status}.`)}
                  >
                    {t('cs2.tracker.readAloud')}
                  </button>
                </>
              )}
            </div>

            {/* Quick sample token pills */}
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 18 }}>
              <span style={{ fontSize: 12, color: '#94a3b8', alignSelf: 'center' }}>Recent Tokens:</span>
              {allIssues.slice(0, 5).map((i) => (
                <button key={i._id} className="cs2-btn" style={{ padding: '4px 10px', fontSize: 11.5 }} onClick={() => setTokenQuery(i.tokenId)}>
                  🎫 {i.tokenId}
                </button>
              ))}
            </div>

            {matched ? (
              <div className="cs2-grid-2">
                <div className="cs2-list-row">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                    <span className="cs2-pill cs2-pill-cyan">🎫 {matched.tokenId}</span>
                    <span className={`cs2-pill ${matched.status === 'resolved' ? 'cs2-pill-green' : 'cs2-pill-amber'}`}>
                      {(matched.status || 'reported').toUpperCase()}
                    </span>
                  </div>
                  <h3 style={{ margin: '0 0 8px 0' }}>
                    {getCategoryMeta(matched.issueType).icon} {getCategoryMeta(matched.issueType).label}: {matched.title}
                  </h3>
                  <p style={{ fontSize: 13, color: '#cbd5e1', lineHeight: 1.5 }}>{matched.description}</p>
                  <div style={{ fontSize: 12, color: '#94a3b8', marginBottom: 12 }}>
                    📍 {matched.location?.streetName}, {matched.location?.area}, {matched.location?.city}
                  </div>
                  <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
                    <div style={{ background: '#fff', padding: 8, borderRadius: 8 }}>
                      <QRCodeCanvas value={`${window.location.origin}/track?token=${matched.tokenId}`} size={84} />
                    </div>
                    <div style={{ fontSize: 12, color: '#94a3b8' }}>
                      <strong style={{ color: '#34d399' }}>🔐 Integrity Proof</strong>
                      <div>Scan QR to share official live status.</div>
                      <div style={{ marginTop: 6 }}>
                        Rate Service:{' '}
                        {[1, 2, 3, 4, 5].map((s) => (
                          <button
                            key={s}
                            type="button"
                            onClick={() => {
                              setRatings(rateIssueResolution(matched.tokenId, s));
                              setToast(`⭐ Thanks for rating ${matched.tokenId}: ${s}/5!`);
                              setTimeout(() => setToast(''), 2500);
                            }}
                            style={{ background: 'transparent', border: 'none', cursor: 'pointer', fontSize: 16, color: (ratings[matched.tokenId]?.stars || 0) >= s ? '#fbbf24' : '#475569' }}
                          >
                            ★
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="cs2-list-row">
                  <h3 style={{ margin: '0 0 12px 0', fontSize: 15 }}>⏱️ Complaint Action Timeline</h3>
                  {buildComplaintTimeline(matched).map((st, idx) => (
                    <div key={idx} style={{ display: 'flex', gap: 10, marginBottom: 12, fontSize: 13 }}>
                      <span>{st.done ? '✅' : '⏳'}</span>
                      <div>
                        <strong style={{ color: st.done ? '#34d399' : '#fbbf24' }}>{st.step}</strong>
                        <div style={{ fontSize: 12, color: '#94a3b8' }}>{st.detail}</div>
                        <div style={{ fontSize: 11, color: '#64748b' }}>{st.time}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div style={{ textAlign: 'center', padding: 36, color: '#94a3b8' }}>
                No token found matching <code>{tokenQuery}</code>. Click any recent token pill above to preview.
              </div>
            )}
          </div>
        ) : (
          <div className="cs2-grid-2">
            {wards.map((w) => {
              const rate = w.total ? Math.round((w.resolved / w.total) * 100) : 0;
              return (
                <div key={w.area} className="cs2-card">
                  <div className="cs2-card-title">
                    <span>📍 {w.area}</span>
                    <span className={`cs2-pill ${rate >= 60 ? 'cs2-pill-green' : 'cs2-pill-amber'}`}>{rate}% Resolved</span>
                  </div>
                  <div style={{ fontSize: 13, color: '#94a3b8', marginBottom: 8 }}>
                    Total Tokens: <strong>{w.total}</strong> • Resolved: <strong>{w.resolved}</strong> • Citizen Upvotes: <strong>👍 {w.votes}</strong>
                  </div>
                  <div className="cs2-meter">
                    <div className="cs2-meter-fill" style={{ width: `${rate}%`, background: rate >= 60 ? '#10b981' : '#f59e0b' }} />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

export default PublicTracker;
