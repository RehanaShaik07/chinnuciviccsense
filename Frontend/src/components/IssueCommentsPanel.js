import React, { useState, useEffect, useCallback } from 'react';
import axios from 'axios';
import { io } from 'socket.io-client';
import { API_BASE_URL, API_URL } from '../config';

export default function IssueCommentsPanel({ issueId, token, role = 'citizen', initialComments = [] }) {
  const [comments, setComments] = useState(initialComments);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  const fetchComments = useCallback(async () => {
    if (!issueId || !token) return;
    try {
      const res = await axios.get(`${API_URL}/issues/${issueId}/comments`, {
        headers: { Authorization: `Bearer ${token}` },
        timeout: 8000
      });
      if (res.data?.success) {
        setComments(res.data.data || []);
      }
    } catch {
      // Keep initial comments if API unreachable
    }
  }, [issueId, token]);

  useEffect(() => {
    setComments(initialComments || []);
    fetchComments();
  }, [issueId, fetchComments]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!issueId) return undefined;
    let socket;
    try {
      socket = io(API_BASE_URL, { transports: ['websocket', 'polling'] });
      socket.on('new_comment', (payload) => {
        if (payload && String(payload.issueId) === String(issueId) && payload.comment) {
          setComments((prev) => {
            const exists = prev.some((c) => c._id && payload.comment._id && String(c._id) === String(payload.comment._id));
            return exists ? prev : [...prev, payload.comment];
          });
        }
      });
    } catch {
      // Ignore socket error
    }
    return () => {
      if (socket) socket.disconnect();
    };
  }, [issueId]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || !token || !issueId) return;
    setSending(true);
    setError('');
    try {
      const res = await axios.post(
        `${API_URL}/issues/${issueId}/comments`,
        { text: trimmed },
        { headers: { Authorization: `Bearer ${token}` }, timeout: 8000 }
      );
      if (res.data?.success) {
        setComments(res.data.thread || [...comments, res.data.data]);
        setText('');
      }
    } catch (err) {
      setError(err?.response?.data?.message || 'Could not post comment.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div style={{
      marginTop: '16px',
      padding: '14px',
      borderRadius: '10px',
      background: '#f8fafc',
      border: '1px solid #e2e8f0'
    }}>
      <h4 style={{ margin: '0 0 10px 0', fontSize: '14px', color: '#0f172a' }}>
        💬 Citizen ↔ Admin Updates ({comments.length})
      </h4>

      <div style={{ maxHeight: '190px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '10px' }}>
        {comments.length === 0 ? (
          <div style={{ fontSize: '12px', color: '#64748b' }}>No comments yet. Start a conversation for live updates.</div>
        ) : (
          comments.map((c, idx) => {
            const isAdmin = c.authorRole === 'admin';
            return (
              <div
                key={c._id || idx}
                style={{
                  padding: '8px 10px',
                  borderRadius: '8px',
                  background: isAdmin ? '#eff6ff' : '#f0fdf4',
                  border: `1px solid ${isAdmin ? '#bfdbfe' : '#bbf7d0'}`,
                  fontSize: '13px'
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '3px', fontSize: '11px', color: '#475569' }}>
                  <span>
                    <strong style={{ color: isAdmin ? '#1d4ed8' : '#15803d' }}>
                      {isAdmin ? '🏛 Admin' : '👤 Citizen'} · {c.authorName || (isAdmin ? 'Admin' : 'Citizen')}
                    </strong>
                  </span>
                  <span>{c.createdAt ? new Date(c.createdAt).toLocaleString() : ''}</span>
                </div>
                <div style={{ color: '#0f172a' }}>{c.text}</div>
              </div>
            );
          })
        )}
      </div>

      {error && <div style={{ color: '#dc2626', fontSize: '12px', marginBottom: '6px' }}>{error}</div>}

      <form onSubmit={handleSubmit} style={{ display: 'flex', gap: '8px' }}>
        <input
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={role === 'admin' ? 'Send official update to citizen…' : 'Add a note or follow-up…'}
          maxLength={1000}
          style={{
            flex: 1,
            padding: '8px 10px',
            borderRadius: '6px',
            border: '1px solid #cbd5e1',
            fontSize: '13px'
          }}
        />
        <button
          type="submit"
          disabled={sending || !text.trim()}
          style={{
            padding: '8px 14px',
            borderRadius: '6px',
            border: 'none',
            background: '#2563eb',
            color: '#fff',
            fontWeight: 700,
            fontSize: '13px',
            cursor: sending || !text.trim() ? 'not-allowed' : 'pointer',
            opacity: sending || !text.trim() ? 0.6 : 1
          }}
        >
          {sending ? '…' : 'Send'}
        </button>
      </form>
    </div>
  );
}
