'use client';

import React, { useState } from 'react';
import { Headphones, Play, Pause, Sparkles, FileAudio } from 'lucide-react';

const EPISODES = [
  {
    id: 'nc-q1',
    title: 'New Cairo Q1 Benchmark & Mivida Price-Per-Meter Brief',
    duration: '04:18',
    summary: 'Deep-dive audio synthesis comparing resale villas vs. developer payment plans across Golden Square.',
  },
  {
    id: 'yield-study',
    title: 'Rental Yield Study: Eastown & Villette Corporate Leases',
    duration: '03:45',
    summary: 'Yield compression trends, EUR/USD hedged tenant contracts, and high-liquidity 3BR inventory.',
  },
];

export default function NotebookLMStudio() {
  const [activeId, setActiveId] = useState(EPISODES[0].id);
  const [playing, setPlaying] = useState(false);

  return (
    <div
      style={{
        background: '#0d1626',
        border: '1px solid rgba(201,168,76,0.28)',
        borderRadius: 18,
        padding: 24,
        color: '#f8fafc',
        display: 'flex',
        flexDirection: 'column',
        gap: 16,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Headphones className="w-5 h-5 text-[#e9c176]" />
          <div>
            <h3 style={{ margin: 0, fontSize: 17, fontWeight: 700 }}>Sierra Audio Intelligence Studio</h3>
            <span style={{ fontSize: 12, color: '#94a3b8' }}>Executive market briefings & investor audio digests</span>
          </div>
        </div>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: '#e9c176' }}>
          <Sparkles className="w-3.5 h-3.5" /> Live Studio Feed
        </span>
      </div>

      <div style={{ display: 'grid', gap: 12 }}>
        {EPISODES.map((ep) => {
          const isCurrent = ep.id === activeId;
          return (
            <div
              key={ep.id}
              onClick={() => setActiveId(ep.id)}
              style={{
                padding: 16,
                borderRadius: 14,
                border: isCurrent ? '1px solid rgba(201,168,76,0.55)' : '1px solid rgba(255,255,255,0.08)',
                background: isCurrent ? 'rgba(201,168,76,0.09)' : 'rgba(255,255,255,0.03)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 14,
                cursor: 'pointer',
              }}
            >
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 14 }}>
                  <FileAudio className="w-4 h-4 text-[#e9c176]" />
                  <span>{ep.title}</span>
                </div>
                <p style={{ margin: '4px 0 0', fontSize: 12.5, color: '#94a3b8' }}>{ep.summary}</p>
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setActiveId(ep.id);
                  setPlaying((p) => (isCurrent ? !p : true));
                }}
                style={{
                  flexShrink: 0,
                  width: 40,
                  height: 40,
                  borderRadius: '50%',
                  background: '#c9a84c',
                  color: '#060a12',
                  border: 'none',
                  display: 'grid',
                  placeItems: 'center',
                  cursor: 'pointer',
                }}
              >
                {isCurrent && playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
