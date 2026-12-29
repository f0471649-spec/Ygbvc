/**
 * Generates crisp, self-contained SVG cinema stills and creator avatars locally
 * so zero unverified external image hosts are ever referenced.
 */

interface PosterTheme {
  bg1: string;
  bg2: string;
  accent: string;
  glow: string;
  motif: 'horizon' | 'city' | 'waves' | 'rings' | 'peaks' | 'grid' | 'studio' | 'road';
}

const POSTER_THEMES: Record<string, PosterTheme> = {
  'midnight-express': { bg1: '#07090F', bg2: '#131A2D', accent: '#E50914', glow: '#3B82F6', motif: 'city' },
  'monsoon-harbor': { bg1: '#080C12', bg2: '#13242E', accent: '#38BDF8', glow: '#0EA5E9', motif: 'waves' },
  'concrete-symphony': { bg1: '#0B0B10', bg2: '#1F1B24', accent: '#F59E0B', glow: '#E50914', motif: 'grid' },
  'northern-drift': { bg1: '#060A14', bg2: '#0F2537', accent: '#67E8F9', glow: '#6366F1', motif: 'peaks' },
  'velvet-circuit': { bg1: '#0D080D', bg2: '#23131A', accent: '#E50914', glow: '#F97316', motif: 'rings' },
  'highland-pass': { bg1: '#0A0D0C', bg2: '#1B2822', accent: '#A7F3D0', glow: '#10B981', motif: 'horizon' },
  'glass-avenue': { bg1: '#090912', bg2: '#1B1C30', accent: '#F87171', glow: '#818CF8', motif: 'city' },
  'analog-archive': { bg1: '#0D0B09', bg2: '#261C14', accent: '#FBBF24', glow: '#EA580C', motif: 'studio' },
  'red-line-run': { bg1: '#0E0708', bg2: '#240E13', accent: '#E50914', glow: '#FB7185', motif: 'road' },
  'short-rain-taxi': { bg1: '#07090E', bg2: '#192233', accent: '#E50914', glow: '#F59E0B', motif: 'city' },
  'short-neon-walk': { bg1: '#0B0712', bg2: '#231426', accent: '#FB7185', glow: '#38BDF8', motif: 'road' },
  'short-subway-spark': { bg1: '#07090E', bg2: '#1E1421', accent: '#E50914', glow: '#FB923C', motif: 'grid' },
  'short-glass-rain': { bg1: '#060A10', bg2: '#12222C', accent: '#67E8F9', glow: '#3B82F6', motif: 'horizon' },
};

const AVATAR_THEMES: Record<string, { initials: string; c1: string; c2: string; ring: string }> = {
  'elena-vance': { initials: 'EV', c1: '#1E1B2E', c2: '#3B1822', ring: '#E50914' },
  'marcus-chen': { initials: 'MC', c1: '#11202E', c2: '#1C2541', ring: '#38BDF8' },
  'sora-takahashi': { initials: 'ST', c1: '#1F1B18', c2: '#332219', ring: '#F59E0B' },
  'nadia-rostova': { initials: 'NR', c1: '#112620', c2: '#18222F', ring: '#34D399' },
};

function sanitizeKey(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 64);
}

export function renderPosterSvg(rawKey: string, vertical: boolean = false): string {
  const key = sanitizeKey(rawKey);
  const theme = POSTER_THEMES[key] || {
    bg1: '#09090D',
    bg2: '#1A1A28',
    accent: '#E50914',
    glow: '#475569',
    motif: 'horizon' as const,
  };

  const w = vertical ? 540 : 960;
  const h = vertical ? 960 : 540;

  let artwork = '';
  if (theme.motif === 'city') {
    artwork = `
      <rect x="${w * 0.08}" y="${h * 0.42}" width="${w * 0.1}" height="${h * 0.58}" fill="#05060A" opacity="0.9"/>
      <rect x="${w * 0.21}" y="${h * 0.26}" width="${w * 0.13}" height="${h * 0.74}" fill="#070910" opacity="0.95"/>
      <rect x="${w * 0.37}" y="${h * 0.36}" width="${w * 0.11}" height="${h * 0.64}" fill="#05060A" opacity="0.88"/>
      <rect x="${w * 0.52}" y="${h * 0.18}" width="${w * 0.16}" height="${h * 0.82}" fill="#06080E" opacity="0.95"/>
      <rect x="${w * 0.72}" y="${h * 0.32}" width="${w * 0.12}" height="${h * 0.68}" fill="#080A12" opacity="0.9"/>
      <rect x="${w * 0.86}" y="${h * 0.46}" width="${w * 0.12}" height="${h * 0.54}" fill="#05060A" opacity="0.85"/>
      <line x1="0" y1="${h * 0.76}" x2="${w}" y2="${h * 0.76}" stroke="${theme.accent}" stroke-width="2" opacity="0.55"/>
      <rect x="${w * 0.55}" y="${h * 0.24}" width="6" height="${h * 0.28}" fill="${theme.accent}" opacity="0.4"/>
      <rect x="${w * 0.24}" y="${h * 0.34}" width="5" height="${h * 0.18}" fill="${theme.glow}" opacity="0.35"/>
    `;
  } else if (theme.motif === 'peaks') {
    artwork = `
      <polygon points="0,${h} ${w * 0.28},${h * 0.38} ${w * 0.56},${h}" fill="#08121E" opacity="0.92"/>
      <polygon points="${w * 0.25},${h} ${w * 0.58},${h * 0.24} ${w * 0.92},${h}" fill="#050B14" opacity="0.96"/>
      <polygon points="${w * 0.58},${h * 0.24} ${w * 0.66},${h * 0.44} ${w * 0.5},${h * 0.5}" fill="${theme.accent}" opacity="0.24"/>
      <polygon points="${w * 0.62},${h} ${w * 0.88},${h * 0.46} ${w * 1.1},${h}" fill="#09131F" opacity="0.85"/>
      <line x1="0" y1="${h * 0.72}" x2="${w}" y2="${h * 0.72}" stroke="${theme.glow}" stroke-width="1" opacity="0.25"/>
    `;
  } else if (theme.motif === 'waves') {
    artwork = `
      <path d="M0 ${h * 0.58} Q ${w * 0.25} ${h * 0.45}, ${w * 0.5} ${h * 0.6} T ${w} ${h * 0.55} V ${h} H 0 Z" fill="#06121A" opacity="0.8"/>
      <path d="M0 ${h * 0.7} Q ${w * 0.3} ${h * 0.58}, ${w * 0.6} ${h * 0.74} T ${w} ${h * 0.68} V ${h} H 0 Z" fill="#040A10" opacity="0.94"/>
      <ellipse cx="${w * 0.5}" cy="${h * 0.38}" rx="${w * 0.22}" ry="${h * 0.04}" fill="${theme.accent}" opacity="0.2"/>
    `;
  } else if (theme.motif === 'rings' || theme.motif === 'studio') {
    artwork = `
      <circle cx="${w * 0.5}" cy="${h * 0.5}" r="${Math.min(w, h) * 0.36}" fill="none" stroke="${theme.accent}" stroke-width="1.5" opacity="0.45"/>
      <circle cx="${w * 0.5}" cy="${h * 0.5}" r="${Math.min(w, h) * 0.26}" fill="none" stroke="${theme.glow}" stroke-width="1" opacity="0.35"/>
      <circle cx="${w * 0.5}" cy="${h * 0.5}" r="${Math.min(w, h) * 0.14}" fill="${theme.accent}" opacity="0.22"/>
      <circle cx="${w * 0.5}" cy="${h * 0.5}" r="${Math.min(w, h) * 0.06}" fill="#09090D" opacity="0.9"/>
    `;
  } else if (theme.motif === 'grid') {
    artwork = `
      <g stroke="${theme.accent}" stroke-opacity="0.2" stroke-width="1">
        <line x1="${w * 0.2}" y1="0" x2="${w * 0.2}" y2="${h}"/>
        <line x1="${w * 0.4}" y1="0" x2="${w * 0.4}" y2="${h}"/>
        <line x1="${w * 0.6}" y1="0" x2="${w * 0.6}" y2="${h}"/>
        <line x1="${w * 0.8}" y1="0" x2="${w * 0.8}" y2="${h}"/>
        <line x1="0" y1="${h * 0.33}" x2="${w}" y2="${h * 0.33}"/>
        <line x1="0" y1="${h * 0.66}" x2="${w}" y2="${h * 0.66}"/>
      </g>
      <rect x="${w * 0.28}" y="${h * 0.24}" width="${w * 0.44}" height="${h * 0.52}" fill="#08080D" opacity="0.7" stroke="${theme.glow}" stroke-opacity="0.25"/>
    `;
  } else if (theme.motif === 'road') {
    artwork = `
      <polygon points="${w * 0.48},${h * 0.45} ${w * 0.52},${h * 0.45} ${w * 0.88},${h} ${w * 0.12},${h}" fill="#06060A" opacity="0.92"/>
      <line x1="${w * 0.5}" y1="${h * 0.46}" x2="${w * 0.5}" y2="${h}" stroke="${theme.accent}" stroke-width="3" stroke-dasharray="22 18" opacity="0.65"/>
      <line x1="0" y1="${h * 0.45}" x2="${w}" y2="${h * 0.45}" stroke="${theme.glow}" stroke-width="1.5" opacity="0.4"/>
      <circle cx="${w * 0.5}" cy="${h * 0.44}" r="${Math.min(w, h) * 0.08}" fill="${theme.accent}" opacity="0.45"/>
    `;
  } else {
    artwork = `
      <ellipse cx="${w * 0.5}" cy="${h * 0.62}" rx="${w * 0.58}" ry="${h * 0.26}" fill="${theme.glow}" opacity="0.16"/>
      <rect x="0" y="${h * 0.62}" width="${w}" height="${h * 0.38}" fill="#05060A" opacity="0.9"/>
      <line x1="0" y1="${h * 0.62}" x2="${w}" y2="${h * 0.62}" stroke="${theme.accent}" stroke-width="2" opacity="0.5"/>
    `;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid slice">
  <defs>
    <linearGradient id="bg-${key}" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${theme.bg1}"/>
      <stop offset="100%" stop-color="${theme.bg2}"/>
    </linearGradient>
    <radialGradient id="gl-${key}" cx="65%" cy="28%" r="60%">
      <stop offset="0%" stop-color="${theme.glow}" stop-opacity="0.34"/>
      <stop offset="55%" stop-color="${theme.accent}" stop-opacity="0.1"/>
      <stop offset="100%" stop-color="#09090D" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="vg-${key}" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#09090D" stop-opacity="0.15"/>
      <stop offset="100%" stop-color="#09090D" stop-opacity="0.7"/>
    </linearGradient>
  </defs>
  <rect width="${w}" height="${h}" fill="url(#bg-${key})"/>
  <rect width="${w}" height="${h}" fill="url(#gl-${key})"/>
  ${artwork}
  <rect width="${w}" height="${h}" fill="url(#vg-${key})"/>
</svg>`;
}

export function renderAvatarSvg(rawSlug: string, ratio: '3x4' | '16x9' | '4x3' = '3x4'): string {
  const slug = sanitizeKey(rawSlug);
  const parts = slug.split('-').filter(Boolean);
  const derivedInitials =
    parts.length >= 2
      ? `${parts[0][0]}${parts[1][0]}`.toUpperCase()
      : slug.slice(0, 2).toUpperCase() || 'KV';
  const theme = AVATAR_THEMES[slug] || {
    initials: derivedInitials,
    c1: '#14141F',
    c2: '#23131A',
    ring: '#E50914',
  };

  const w = ratio === '3x4' ? 240 : 320;
  const h = ratio === '16x9' ? 180 : ratio === '4x3' ? 240 : 320;
  const pad = ratio === '3x4' ? 20 : 16;
  const rx = ratio === '4x3' ? 0 : 14;
  const cx = w / 2;
  const textY = ratio === '16x9' ? 78 : ratio === '4x3' ? 128 : 168;
  const lineY = ratio === '16x9' ? 96 : ratio === '4x3' ? 154 : 196;
  const fontSize = ratio === '16x9' ? 46 : ratio === '4x3' ? 62 : 68;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid slice">
  <defs>
    <linearGradient id="av-${slug}" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${theme.c1}"/>
      <stop offset="100%" stop-color="${theme.c2}"/>
    </linearGradient>
    <radialGradient id="ag-${slug}" cx="50%" cy="28%" r="70%">
      <stop offset="0%" stop-color="${theme.ring}" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="#09090D" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="${w}" height="${h}" fill="url(#av-${slug})"/>
  <rect width="${w}" height="${h}" fill="url(#ag-${slug})"/>
  <rect x="${pad}" y="${pad}" width="${w - pad * 2}" height="${h - pad * 2}" rx="${rx}" fill="none" stroke="${theme.ring}" stroke-opacity="0.32" stroke-width="1.5"/>
  <line x1="${cx - 32}" y1="${lineY}" x2="${cx + 32}" y2="${lineY}" stroke="${theme.ring}" stroke-opacity="0.7" stroke-width="2" stroke-linecap="round"/>
  <text x="${cx}" y="${textY}" text-anchor="middle" fill="#F8FAFC" font-family="Outfit, system-ui, sans-serif" font-size="${fontSize}" font-weight="700" letter-spacing="4">${theme.initials}</text>
</svg>`;
}
