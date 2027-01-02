'use client';

/**
 * Sierra Estates — Unified Live WhatsApp Chat & Inbox Viewer
 *
 * Shows all reachable WhatsApp messages right inside /admin/whatsapp:
 *   - Live harvested group/DM units (GET /api/harvester/recent)
 *   - Client requests (client_requests.jsonl when on local host)
 *   - Outbound/inbound queue messages (Supabase whatsapp_queue)
 *   - Live groups directory across ready lines (GET /api/groups)
 *   - Inline direct reply via POST /api/admin/whatsapp/direct-send
 *
 * Opens compact inside the Ops Deck and expands fullscreen with 1 click.
 * Zero fabricated messages: displays exact source status honestly.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { getLineRole, type WhatsAppLineRole } from '../../../../lib/openwa-config';
import { normalizeEgyptianPhone } from '../../../../lib/utils/phone';
import { SiteConfig } from '@/lib/config';

interface ChatLine {
  id: string;
  phone?: string | null;
  status: string;
  role?: WhatsAppLineRole;
}

interface ChatMessage {
  id: string;
  kind: 'unit' | 'client_request' | 'outbound_queue';
  direction: 'inbound' | 'outbound';
  lineId: string;
  senderName: string;
  phone: string | null;
  sourceChat: string;
  text: string;
  timestamp: string | null;
  meta?: Record<string, string | number | null>;
}

interface ChatGroup {
  sessionId: string;
  id: string;
  name: string;
  unreadCount?: number;
}

interface SourceStatus {
  ok: boolean;
  count: number;
  error?: string;
}

interface Props {
  lines: ChatLine[];
  isAr: boolean;
  onNotify: (msg: string, kind?: 'ok' | 'bad' | 'info') => void;
  onExpandLineScreen?: (lineId: string) => void;
}

type KindTab = 'all' | 'client_request' | 'unit' | 'outbound_queue' | 'groups';

export default function WhatsAppChatFeed({ lines, isAr, onNotify, onExpandLineScreen }: Props) {
  const [tab, setTab] = useState<KindTab>('all');
  const [lineFilter, setLineFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [expanded, setExpanded] = useState(false);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [groups, setGroups] = useState<ChatGroup[]>([]);
  const [groupsTotal, setGroupsTotal] = useState(0);
  const [sources, setSources] = useState<Record<string, SourceStatus>>({});
  const [loading, setLoading] = useState(false);

  const [replyTarget, setReplyTarget] = useState<ChatMessage | null>(null);
  const [replyLine, setReplyLine] = useState<string>('line-3');
  const [replyText, setReplyText] = useState('');
  const [sendingReply, setSendingReply] = useState(false);

  const loadFeed = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (lineFilter !== 'all') qs.set('line', lineFilter);
      if (tab !== 'all' && tab !== 'groups') qs.set('kind', tab);
      if (search.trim()) qs.set('q', search.trim());
      if (tab === 'groups') qs.set('includeGroups', '1');
      qs.set('limit', expanded ? '200' : '80');

      const res = await fetch(`/api/admin/whatsapp/chat-feed?${qs.toString()}`, { cache: 'no-store' });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.ok) {
        setMessages(Array.isArray(json.messages) ? json.messages : []);
        setGroups(Array.isArray(json.groups) ? json.groups : []);
        setGroupsTotal(Number(json.groupsTotal || 0));
        setSources(json.sources || {});
      } else {
        onNotify(String(json?.error || 'Chat feed unavailable'), 'bad');
      }
    } catch {
      onNotify(isAr ? 'تعذر تحميل رسائل الواتساب' : 'Failed to load chat feed', 'bad');
    } finally {
      setLoading(false);
    }
  }, [lineFilter, tab, search, expanded, isAr, onNotify]);

  useEffect(() => {
    void loadFeed();
  }, [loadFeed]);

  useEffect(() => {
    if (!autoRefresh) return;
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadFeed();
      }
    }, 10000);
    return () => clearInterval(id);
  }, [autoRefresh, loadFeed]);

  const openReply = (msg: ChatMessage) => {
    const norm = normalizeEgyptianPhone(msg.phone);
    if (!norm) {
      onNotify(isAr ? 'لا يوجد رقم مصري صالح للرد عليه' : 'No valid Egyptian mobile number on this message', 'info');
      return;
    }
    setReplyTarget(msg);
    const defaultLine =
      msg.lineId && lines.some((l) => l.id === msg.lineId)
        ? msg.lineId
        : msg.kind === 'client_request'
          ? 'line-3'
          : 'line-1';
    setReplyLine(defaultLine);
    setReplyText('');
  };

  const sendReply = async () => {
    if (!replyTarget || !replyText.trim()) return;
    const norm = normalizeEgyptianPhone(replyTarget.phone);
    if (!norm) return;
    setSendingReply(true);
    try {
      const res = await fetch('/api/admin/whatsapp/direct-send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recipients: [{ phone: norm, name: replyTarget.senderName }],
          body: replyText.trim(),
          sessionId: replyLine,
        }),
      });
      const json = await res.json().catch(() => null);
      if (json?.success) {
        onNotify(isAr ? `تم إرسال الرد من ${replyLine}` : `Reply sent via ${replyLine}`, 'ok');
        setReplyTarget(null);
        setReplyText('');
        void loadFeed();
      } else {
        onNotify(String(json?.error || json?.results?.[0]?.error || 'Reply failed'), 'bad');
      }
    } catch {
      onNotify(isAr ? 'فشل إرسال الرد' : 'Network error sending reply', 'bad');
    } finally {
      setSendingReply(false);
    }
  };

  const selectedLineObj = lines.find((l) => l.id === replyLine);
  const replyLineRole = selectedLineObj ? selectedLineObj.role || getLineRole(selectedLineObj.id, selectedLineObj.phone) : 'owners';

  const bodyContent = (
    <div className="iq-panel-bd" style={{ gap: 10 }}>
      {/* Tabs + Line filter + Search */}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <div className="iq-seg">
          <button className={tab === 'all' ? 'is-active' : ''} onClick={() => setTab('all')}>
            {isAr ? 'الكل' : 'All'}
          </button>
          <button className={tab === 'client_request' ? 'is-active' : ''} onClick={() => setTab('client_request')}>
            {isAr ? 'طلبات العملاء' : 'Clients'}
          </button>
          <button className={tab === 'unit' ? 'is-active' : ''} onClick={() => setTab('unit')}>
            {isAr ? 'وحدات' : 'Units'}
          </button>
          <button className={tab === 'outbound_queue' ? 'is-active' : ''} onClick={() => setTab('outbound_queue')}>
            {isAr ? 'الصادر' : 'Queue'}
          </button>
          <button className={tab === 'groups' ? 'is-active' : ''} onClick={() => setTab('groups')}>
            {isAr ? 'الجروبات' : 'Groups'}{groupsTotal ? ` (${groupsTotal})` : ''}
          </button>
        </div>

        <select
          className="iq-select"
          style={{ width: 'auto', fontSize: 10.5, padding: '4px 20px 4px 8px' }}
          value={lineFilter}
          onChange={(e) => setLineFilter(e.target.value)}
        >
          <option value="all">{isAr ? 'كل الخطوط' : 'All Lines'}</option>
          {lines.map((l) => {
            const role = l.role || getLineRole(l.id, l.phone);
            const tag = role === 'vip' ? 'VIP' : role === 'clients' ? '011' : '010';
            return (
              <option key={l.id} value={l.id}>
                {l.id} [{tag}] {l.phone ? `· +${String(l.phone).replace(/\D/g, '')}` : ''}
              </option>
            );
          })}
        </select>

        <input
          className="iq-input"
          style={{ flex: '1 1 180px', fontSize: 11, padding: '4px 8px' }}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={isAr ? 'بحث بالرقم أو الاسم أو الجروب أو الكمبوند…' : 'Search phone, sender, group, text…'}
        />

        <label style={{ fontSize: 10, display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer', color: 'var(--iq-dim)' }}>
          <input type="checkbox" checked={autoRefresh} onChange={(e) => setAutoRefresh(e.target.checked)} />
          Live 10s
        </label>
      </div>

      {/* Honest live sources strip */}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', fontSize: 9.5, fontFamily: 'var(--iq-font-mono)' }}>
        {Object.entries(sources).map(([name, st]) => (
          <span key={name} className={`iq-chip ${st.ok ? 'ok' : 'warn'}`} style={{ fontSize: 9 }} title={st.error || ''}>
            {name}: {st.ok ? st.count : st.error || 'off'}
          </span>
        ))}
      </div>

      {/* Main chat list or groups directory */}
      {tab === 'groups' ? (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))',
            gap: 8,
            maxHeight: expanded ? '68vh' : 290,
            overflowY: 'auto',
            paddingRight: 2,
          }}
        >
          {groups.length === 0 ? (
            <div style={{ fontSize: 11, color: 'var(--iq-dim)', padding: 18 }}>
              {loading ? 'Loading groups…' : isAr ? 'لا توجد جروبات مطابقة الآن' : 'No groups returned yet.'}
            </div>
          ) : (
            groups.map((g) => (
              <div
                key={`${g.sessionId}-${g.id}`}
                style={{
                  background: 'rgba(7,11,29,0.7)',
                  border: '1px solid var(--iq-edge)',
                  borderRadius: 8,
                  padding: '8px 10px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                  <span className="iq-chip cyan" style={{ fontSize: 8.5 }}>{g.sessionId}</span>
                  {(g.unreadCount ?? 0) > 0 && (
                    <span className="iq-chip gold" style={{ fontSize: 8.5 }}>{g.unreadCount} unread</span>
                  )}
                </div>
                <strong style={{ fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{g.name}</strong>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 9, color: 'var(--iq-faint)', fontFamily: 'var(--iq-font-mono)' }}>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{g.id}</span>
                  {onExpandLineScreen && (
                    <button className="iq-btn iq-btn-ghost iq-btn-sm" style={{ padding: '1px 5px', fontSize: 8.5 }} onClick={() => onExpandLineScreen(g.sessionId)}>
                      Screen
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      ) : (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            maxHeight: expanded ? '66vh' : 340,
            overflowY: 'auto',
            padding: 8,
            borderRadius: 10,
            background: '#050814',
            border: '1px solid var(--iq-edge)',
          }}
        >
          {messages.length === 0 ? (
            <div style={{ fontSize: 11, color: 'var(--iq-dim)', textAlign: 'center', padding: '26px 0' }}>
              {loading ? 'Loading messages…' : isAr ? 'لا توجد رسائل مطابقة حالياً' : 'No matching WhatsApp messages yet.'}
            </div>
          ) : (
            messages.map((m) => {
              const isOut = m.direction === 'outbound';
              const hasValidPhone = Boolean(normalizeEgyptianPhone(m.phone));
              const badgeCls = m.kind === 'client_request' ? 'gold' : m.kind === 'outbound_queue' ? 'ok' : 'cyan';
              const badgeLabel = m.kind === 'client_request' ? 'CLIENT' : m.kind === 'outbound_queue' ? 'SENT/QUEUE' : 'UNIT';
              return (
                <div
                  key={m.id}
                  style={{
                    alignSelf: isOut ? 'flex-end' : 'flex-start',
                    maxWidth: '92%',
                    background: isOut ? 'rgba(16, 86, 62, 0.35)' : 'rgba(18, 28, 56, 0.85)',
                    border: `1px solid ${isOut ? 'rgba(46,160,67,0.4)' : 'rgba(148,163,184,0.2)'}`,
                    borderRadius: 10,
                    padding: '8px 11px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 9.5 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                      <strong style={{ color: 'var(--iq-text)' }}>{m.senderName}</strong>
                      <span className={`iq-chip ${badgeCls}`} style={{ fontSize: 8 }}>{badgeLabel}</span>
                      <span className="iq-chip" style={{ fontSize: 8 }}>{m.lineId}</span>
                      {m.sourceChat && (
                        <span style={{ color: 'var(--iq-faint)', fontSize: 9 }}>· {m.sourceChat}</span>
                      )}
                    </div>
                    <span className="iq-mono" style={{ color: 'var(--iq-faint)', fontSize: 9 }}>
                      {m.timestamp ? new Date(m.timestamp).toLocaleString() : '—'}
                    </span>
                  </div>

                  <div dir="auto" style={{ fontSize: 12, lineHeight: 1.5, whiteSpace: 'pre-wrap', color: '#e2e8f0' }}>
                    {m.text}
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 9.5, color: 'var(--iq-faint)' }}>
                    <div style={{ display: 'flex', gap: 8, fontFamily: 'var(--iq-font-mono)' }}>
                      {m.phone && <span>📞 {m.phone}</span>}
                      {m.meta?.compound && <span>📍 {String(m.meta.compound)}</span>}
                      {m.meta?.price && <span>💰 {String(m.meta.price)}</span>}
                      {m.meta?.status && <span>status: {String(m.meta.status)}</span>}
                    </div>
                    <div style={{ display: 'flex', gap: 5 }}>
                      {hasValidPhone && (
                        <button
                          className="iq-btn iq-btn-gold iq-btn-sm"
                          style={{ padding: '2px 7px', fontSize: 9 }}
                          onClick={() => openReply(m)}
                        >
                          ↩ {isAr ? 'رد' : 'Reply'}
                        </button>
                      )}
                      {onExpandLineScreen && m.lineId.startsWith('line-') && (
                        <button
                          className="iq-btn iq-btn-ghost iq-btn-sm"
                          style={{ padding: '2px 7px', fontSize: 9 }}
                          onClick={() => onExpandLineScreen(m.lineId)}
                        >
                          Screen
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Inline Reply Bar */}
      {replyTarget && (
        <div
          style={{
            padding: 10,
            borderRadius: 10,
            background: 'rgba(15, 23, 42, 0.95)',
            border: '1px solid rgba(240,192,64,0.45)',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6, fontSize: 11 }}>
            <span>
              {isAr ? 'رد مباشر إلى:' : 'Reply to:'} <strong>{replyTarget.senderName}</strong>{' '}
              <span className="iq-mono">({normalizeEgyptianPhone(replyTarget.phone)})</span>
            </span>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <select
                className="iq-select"
                style={{ width: 'auto', fontSize: 10, padding: '3px 18px 3px 8px' }}
                value={replyLine}
                onChange={(e) => setReplyLine(e.target.value)}
              >
                {lines.map((l) => {
                  const r = l.role || getLineRole(l.id, l.phone);
                  return (
                    <option key={l.id} value={l.id}>
                      {l.id} [{r === 'vip' ? 'VIP' : r === 'clients' ? '011' : '010'}]
                    </option>
                  );
                })}
              </select>
              <button className="iq-btn iq-btn-ghost iq-btn-sm" onClick={() => setReplyTarget(null)}>✕</button>
            </div>
          </div>
          {replyLineRole === 'vip' && (
            <div style={{ fontSize: 10, color: '#f0c040' }}>
              ⚠ {isAr ? `أنت على وشك الإرسال من رقمك الـ VIP (${SiteConfig.contact.whatsappE164})` : `Sending from VIP line (${SiteConfig.contact.whatsappE164})`}
            </div>
          )}
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              className="iq-input"
              dir="auto"
              style={{ flex: 1, fontSize: 12 }}
              value={replyText}
              onChange={(e) => setReplyText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void sendReply();
                }
              }}
              placeholder={isAr ? 'اكتب ردك هنا واضغط Enter…' : 'Type reply and press Enter…'}
            />
            <button className="iq-btn iq-btn-green iq-btn-sm" disabled={sendingReply || !replyText.trim()} onClick={sendReply}>
              {sendingReply ? '…' : isAr ? 'إرسال' : 'Send'}
            </button>
          </div>
        </div>
      )}
    </div>
  );

  if (expanded) {
    return (
      <div
        role="dialog"
        aria-modal="true"
        onClick={() => setExpanded(false)}
        style={{
          position: 'fixed',
          inset: 0,
          background: 'rgba(3, 6, 18, 0.88)',
          zIndex: 1005,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 18,
        }}
      >
        <div
          className="iq-panel"
          onClick={(e) => e.stopPropagation()}
          style={{ width: 'min(1180px, 97vw)', maxHeight: '94vh', display: 'flex', flexDirection: 'column' }}
        >
          <div className="iq-panel-inner" style={{ display: 'flex', flexDirection: 'column', maxHeight: '94vh' }}>
            <div className="iq-panel-hd">
              <span className="iq-panel-ic">💬</span>
              <span className="iq-panel-title">
                {isAr ? 'صندوق كل رسائل الواتساب (مباشر)' : 'Live WhatsApp Messages Chat'}
              </span>
              <span className="iq-panel-meta">
                <button className="iq-btn iq-btn-ghost iq-btn-sm" onClick={() => void loadFeed()} disabled={loading}>
                  {loading ? '…' : '↻'}
                </button>
                <button className="iq-btn iq-btn-gold iq-btn-sm" onClick={() => setExpanded(false)}>
                  ⤡ {isAr ? 'تصغير' : 'Compact'}
                </button>
              </span>
            </div>
            {bodyContent}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div id="iq-sec-chat-feed" className="iq-panel">
      <div className="iq-panel-inner">
        <div className="iq-panel-hd">
          <span className="iq-panel-ic">💬</span>
          <span className="iq-panel-title">
            {isAr ? 'صندوق كل رسائل الواتساب (مباشر)' : 'Live WhatsApp Messages Chat'}
          </span>
          <span className="iq-panel-meta">
            <span className="iq-chip cyan">{messages.length} msgs</span>
            <button className="iq-btn iq-btn-ghost iq-btn-sm" onClick={() => void loadFeed()} disabled={loading}>
              {loading ? '…' : '↻'}
            </button>
            <button className="iq-btn iq-btn-gold iq-btn-sm" onClick={() => setExpanded(true)}>
              ⤢ {isAr ? 'تكبير الشات' : 'Expand'}
            </button>
          </span>
        </div>
        {bodyContent}
      </div>
    </div>
  );
}
