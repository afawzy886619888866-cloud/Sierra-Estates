import React from 'react';
import {
  Radar,
  Sparkles,
  Target,
  TrendingUp,
  BadgeDollarSign,
  Home,
  Map,
  Video,
} from 'lucide-react';

export const AI_ICONS: Record<string, React.ReactNode> = {
  radar: <Radar className="i" size={20} />,
  engine: <Sparkles className="i" size={20} />,
  match: <Target className="i" size={20} />,
  roi: <TrendingUp className="i" size={20} />,
  price: <BadgeDollarSign className="i" size={20} />,
  dream: <Home className="i" size={20} />,
  imap: <Map className="i" size={20} />,
  tour: <Video className="i" size={20} />,
};
