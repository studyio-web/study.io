/**
 * Official In-App Avatar Vault & Utilities for study.io
 *
 * Rules:
 * - Only avatars available within the app are permitted.
 * - External OAuth profile pictures (e.g. Google account avatars from googleusercontent.com)
 *   are strictly disallowed and automatically mapped to app preset avatars.
 *
 * FREE_AVATAR_IMAGE_MAP decouples the canonical avatar ID (the DiceBear URL stored in the DB)
 * from the displayed local artwork file. This lets us swap artwork without touching any DB values,
 * user selections, or ID references. The IDs remain the DiceBear URLs; the images are local SVGs.
 */

/**
 * Maps each free DiceBear avatar ID to its local artwork path.
 * Keys are the exact ID strings stored in the DB / avatar selection.
 * Values are the displayed image paths (local SVG files).
 */
export const FREE_AVATAR_IMAGE_MAP: Record<string, string> = {
  // Scholars & Archivists (12)
  'https://api.dicebear.com/9.x/micah/svg?seed=Sage1':   '/images/avatars/scholars/sage1.webp?v=3',
  'https://api.dicebear.com/9.x/micah/svg?seed=Cipher':  '/images/avatars/scholars/cipher.webp?v=3',
  'https://api.dicebear.com/9.x/micah/svg?seed=Aura':    '/images/avatars/scholars/aura.webp?v=3',
  'https://api.dicebear.com/9.x/micah/svg?seed=Raven':   '/images/avatars/scholars/raven.webp?v=3',
  'https://api.dicebear.com/9.x/micah/svg?seed=Atlas':   '/images/avatars/scholars/atlas.webp?v=3',
  'https://api.dicebear.com/9.x/micah/svg?seed=Zenith':  '/images/avatars/scholars/zenith.webp?v=3',
  'https://api.dicebear.com/9.x/micah/svg?seed=Orion':   '/images/avatars/scholars/orion.webp?v=3',
  'https://api.dicebear.com/9.x/micah/svg?seed=Lyra':    '/images/avatars/scholars/lyra.webp?v=3',
  'https://api.dicebear.com/9.x/micah/svg?seed=Kaelen':  '/images/avatars/scholars/kaelen.webp?v=3',
  'https://api.dicebear.com/9.x/micah/svg?seed=Nova':    '/images/avatars/scholars/nova.webp?v=3',
  'https://api.dicebear.com/9.x/micah/svg?seed=Vesper':  '/images/avatars/scholars/vesper.webp?v=3',
  'https://api.dicebear.com/9.x/micah/svg?seed=Rowan':   '/images/avatars/scholars/rowan.webp?v=3',
  // Adventurers & Strategists (12)
  'https://api.dicebear.com/9.x/adventurer/svg?seed=Alchemist':  '/images/avatars/adventurers/alchemist.webp?v=3',
  'https://api.dicebear.com/9.x/adventurer/svg?seed=Novelist':   '/images/avatars/adventurers/novelist.webp?v=3',
  'https://api.dicebear.com/9.x/adventurer/svg?seed=Tactician':  '/images/avatars/adventurers/tactician.webp?v=3',
  'https://api.dicebear.com/9.x/adventurer/svg?seed=Oracle':     '/images/avatars/adventurers/oracle.webp?v=3',
  'https://api.dicebear.com/9.x/adventurer/svg?seed=Vanguard':   '/images/avatars/adventurers/vanguard.webp?v=3',
  'https://api.dicebear.com/9.x/adventurer/svg?seed=Chronos':    '/images/avatars/adventurers/chronos.webp?v=3',
  'https://api.dicebear.com/9.x/adventurer/svg?seed=Shinobi':    '/images/avatars/adventurers/shinobi.webp?v=3',
  'https://api.dicebear.com/9.x/adventurer/svg?seed=Sorcerer':   '/images/avatars/adventurers/sorcerer.webp?v=3',
  'https://api.dicebear.com/9.x/adventurer/svg?seed=Paladin':    '/images/avatars/adventurers/paladin.webp?v=3',
  'https://api.dicebear.com/9.x/adventurer/svg?seed=Ranger':     '/images/avatars/adventurers/ranger.webp?v=3',
  'https://api.dicebear.com/9.x/adventurer/svg?seed=Glitch':     '/images/avatars/adventurers/glitch.webp?v=3',
  'https://api.dicebear.com/9.x/adventurer/svg?seed=Explorer':   '/images/avatars/adventurers/explorer.webp?v=3',
  // Cybernetic Cognition (6)
  'https://api.dicebear.com/9.x/bottts-neutral/svg?seed=QuantumCore':    '/images/avatars/cybernetic/quantum-core.svg',
  'https://api.dicebear.com/9.x/bottts-neutral/svg?seed=CyberZen':       '/images/avatars/cybernetic/cyber-zen.svg',
  'https://api.dicebear.com/9.x/bottts-neutral/svg?seed=NeuroByte':      '/images/avatars/cybernetic/neuro-byte.svg',
  'https://api.dicebear.com/9.x/bottts-neutral/svg?seed=EchoProtocol':   '/images/avatars/cybernetic/echo-protocol.svg',
  'https://api.dicebear.com/9.x/bottts-neutral/svg?seed=MatrixSoul':     '/images/avatars/cybernetic/matrix-soul.svg',
  'https://api.dicebear.com/9.x/bottts-neutral/svg?seed=Axiom':          '/images/avatars/cybernetic/axiom.svg',
  // Minimalist Sigils (8)
  'https://api.dicebear.com/9.x/shapes/svg?seed=Focus':      '/images/avatars/sigils/focus.svg',
  'https://api.dicebear.com/9.x/shapes/svg?seed=Catalyst':   '/images/avatars/sigils/catalyst.svg',
  'https://api.dicebear.com/9.x/shapes/svg?seed=Vector':     '/images/avatars/sigils/vector.svg',
  'https://api.dicebear.com/9.x/shapes/svg?seed=Prism':      '/images/avatars/sigils/prism.svg',
  'https://api.dicebear.com/9.x/shapes/svg?seed=Eclipse':    '/images/avatars/sigils/eclipse.svg',
  'https://api.dicebear.com/9.x/shapes/svg?seed=NexusOrbit': '/images/avatars/sigils/nexus-orbit.svg',
  'https://api.dicebear.com/9.x/shapes/svg?seed=Hypercube':  '/images/avatars/sigils/hypercube.svg',
  'https://api.dicebear.com/9.x/shapes/svg?seed=Monolith':   '/images/avatars/sigils/monolith.svg',
  // Preset defaults (6)
  'https://api.dicebear.com/9.x/micah/svg?seed=ScholarA&backgroundColor=0d1117':          '/images/avatars/scholars/sage1.webp?v=3',
  'https://api.dicebear.com/9.x/adventurer/svg?seed=Archivist&backgroundColor=0d1117':    '/images/avatars/adventurers/alchemist.webp?v=3',
  'https://api.dicebear.com/9.x/bottts-neutral/svg?seed=Nexus&backgroundColor=0d1117':    '/images/avatars/cybernetic/quantum-core.svg',
  'https://api.dicebear.com/9.x/shapes/svg?seed=FocusSigil&backgroundColor=0d1117':       '/images/avatars/sigils/focus.svg',
  'https://api.dicebear.com/9.x/micah/svg?seed=Nocturne&backgroundColor=0d1117':          '/images/avatars/scholars/raven.webp?v=3',
  'https://api.dicebear.com/9.x/lorelei/svg?seed=Lyra&backgroundColor=0d1117':            '/images/avatars/scholars/lyra.webp?v=3',
  // Classic Elite (moved to Free tier, 12)
  'https://api.dicebear.com/9.x/adventurer/svg?seed=RoninScholar&backgroundColor=181116':    '/images/avatars/premium-pro/obsidian-kabuto.svg',
  'https://api.dicebear.com/9.x/adventurer/svg?seed=VerdantAlchemist&backgroundColor=0d1f18': '/images/avatars/premium-pro/celestial-owl.svg',
  'https://api.dicebear.com/9.x/adventurer/svg?seed=Grandmaster&backgroundColor=28190e':   '/images/avatars/premium/cyber-librarian.png',
  'https://api.dicebear.com/9.x/adventurer/svg?seed=Celestial&backgroundColor=0e2329':     '/images/avatars/premium/alchemist.png',
  'https://api.dicebear.com/9.x/adventurer/svg?seed=NeonArchivist&backgroundColor=0d1a22': '/images/avatars/premium-pro/golden-koi.svg',
  'https://api.dicebear.com/9.x/adventurer/svg?seed=ValkyriePrime&backgroundColor=1c1526': '/images/avatars/premium/moon-oracle.png',
  'https://api.dicebear.com/9.x/bottts-neutral/svg?seed=ApexCore&backgroundColor=1a1a2e':  '/images/avatars/premium/phoenix-archivist.png',
  'https://api.dicebear.com/9.x/shapes/svg?seed=GoldenSigil&backgroundColor=2b1e09':       '/images/avatars/premium/crystal-mage.png',
  'https://api.dicebear.com/9.x/micah/svg?seed=ChronoLord&backgroundColor=1c1328':         '/images/avatars/premium/clockwork-inventor.png',
  'https://api.dicebear.com/9.x/lorelei/svg?seed=AstralWeaver&backgroundColor=111326':     '/images/avatars/premium-pro/cyber-kitsune.svg',
  'https://api.dicebear.com/9.x/adventurer/svg?seed=PhantomBlade&backgroundColor=151824':  '/images/avatars/premium/samurai-scholar.png',
  'https://api.dicebear.com/9.x/shapes/svg?seed=StarlightCrown&backgroundColor=251b0d':    '/images/avatars/premium/celestial-cartographer.png',
};

/**
 * Returns the local artwork path for any avatar ID (DiceBear URL or local path).
 * Falls back to the original URL if no local artwork is registered.
 */
export function resolveAvatarImage(id?: string | null): string {
  if (!id || typeof id !== 'string') return '';
  const trimmed = id.trim();
  if (!trimmed) return '';

  // Premium collectibles first
  const premium = PREMIUM_AVATAR_MAP[trimmed];
  if (premium) return premium.image;

  // Free avatar local artwork map
  const local = FREE_AVATAR_IMAGE_MAP[trimmed];
  if (local) return local;

  // Check seed parameter in URL
  const seedMatch = trimmed.match(/[?&]seed=([^&]+)/);
  if (seedMatch) {
    const seed = seedMatch[1];
    // Check premium by seed
    for (const c of PREMIUM_COLLECTIBLES) {
      if (c.id.includes(`seed=${seed}`)) {
        return c.image;
      }
    }
    // Check free map by seed
    for (const [key, val] of Object.entries(FREE_AVATAR_IMAGE_MAP)) {
      if (key.includes(`seed=${seed}`)) {
        return val;
      }
    }
  }

  // Legacy .svg path lookups mapping to .webp?v=3
  if (trimmed.startsWith('/images/avatars/scholars/') && trimmed.endsWith('.svg')) {
    const base = trimmed.replace('/images/avatars/scholars/', '').replace('.svg', '');
    return `/images/avatars/scholars/${base}.webp?v=3`;
  }
  if (trimmed.startsWith('/images/avatars/adventurers/') && trimmed.endsWith('.svg')) {
    const base = trimmed.replace('/images/avatars/adventurers/', '').replace('.svg', '');
    return `/images/avatars/adventurers/${base}.webp?v=3`;
  }

  // Passthrough for already-local paths
  if (trimmed.startsWith('/')) return trimmed;

  // Fallback: original DiceBear URL (graceful degradation while artwork is deploying)
  return trimmed;
}

export const PRESET_AVATARS = [
  'https://api.dicebear.com/9.x/micah/svg?seed=ScholarA&backgroundColor=0d1117',
  'https://api.dicebear.com/9.x/adventurer/svg?seed=Archivist&backgroundColor=0d1117',
  'https://api.dicebear.com/9.x/bottts-neutral/svg?seed=Nexus&backgroundColor=0d1117',
  'https://api.dicebear.com/9.x/shapes/svg?seed=FocusSigil&backgroundColor=0d1117',
  'https://api.dicebear.com/9.x/micah/svg?seed=Nocturne&backgroundColor=0d1117',
  'https://api.dicebear.com/9.x/lorelei/svg?seed=Lyra&backgroundColor=0d1117',
];

export interface PremiumAvatarCollectible {
  id: string; // The canonical saved ID
  name: string;
  slug: string;
  rarity: 'Epic' | 'Legendary';
  image: string;
  signatureColor: string;
  glowColor: string;
  borderColor: string;
}

export const PREMIUM_COLLECTIBLES: PremiumAvatarCollectible[] = [
  {
    id: 'https://api.dicebear.com/9.x/lorelei/svg?seed=Archmage&backgroundColor=241d0b',
    name: 'Arcane Scholar',
    slug: 'arcane-scholar',
    rarity: 'Epic',
    image: '/images/avatars/premium/arcane-scholar.png',
    signatureColor: '#A855F7',
    glowColor: 'rgba(168, 85, 247, 0.45)',
    borderColor: '#C084FC',
  },
  {
    id: 'https://api.dicebear.com/9.x/lorelei/svg?seed=Sovereign&backgroundColor=141f2d',
    name: 'Void Walker',
    slug: 'void-walker',
    rarity: 'Epic',
    image: '/images/avatars/premium/void-walker.png',
    signatureColor: '#22D3EE',
    glowColor: 'rgba(34, 211, 238, 0.45)',
    borderColor: '#38BDF8',
  },
  {
    id: 'https://api.dicebear.com/9.x/lorelei/svg?seed=Empress&backgroundColor=1a1625',
    name: 'Dragon Sage',
    slug: 'dragon-sage',
    rarity: 'Epic',
    image: '/images/avatars/premium/dragon-sage.png',
    signatureColor: '#F59E0B',
    glowColor: 'rgba(245, 158, 11, 0.45)',
    borderColor: '#FDE68A',
  },
  {
    id: 'https://api.dicebear.com/9.x/lorelei/svg?seed=Solaris&backgroundColor=1f142b',
    name: 'Astral Monk',
    slug: 'astral-monk',
    rarity: 'Epic',
    image: '/images/avatars/premium/astral-monk.png',
    signatureColor: '#10B981',
    glowColor: 'rgba(16, 185, 129, 0.45)',
    borderColor: '#34D399',
  },
  {
    id: 'https://api.dicebear.com/9.x/lorelei/svg?seed=CrimsonStrategist&backgroundColor=1f1014',
    name: 'Sakura Moon',
    slug: 'sakura-moon',
    rarity: 'Epic',
    image: '/images/avatars/premium-pro/sakura-moon.svg',
    signatureColor: '#FB7185',
    glowColor: 'rgba(251, 113, 133, 0.45)',
    borderColor: '#FDA4AF',
  },
  {
    id: 'https://api.dicebear.com/9.x/adventurer/svg?seed=LunarOracle&backgroundColor=101829',
    name: 'Lunar Eclipse',
    slug: 'lunar-eclipse',
    rarity: 'Epic',
    image: '/images/avatars/premium-pro/lunar-eclipse.svg',
    signatureColor: '#93C5FD',
    glowColor: 'rgba(147, 197, 253, 0.45)',
    borderColor: '#BAE6FD',
  },
  {
    id: 'https://api.dicebear.com/9.x/bottts-neutral/svg?seed=SolarSovereign&backgroundColor=1e170c',
    name: 'Nebula Astronaut',
    slug: 'nebula-astronaut',
    rarity: 'Legendary',
    image: '/images/avatars/premium-pro/nebula-astronaut.svg',
    signatureColor: '#C084FC',
    glowColor: 'rgba(192, 132, 252, 0.5)',
    borderColor: '#DDD6FE',
  },
  {
    id: 'https://api.dicebear.com/9.x/shapes/svg?seed=PrismSavant&backgroundColor=0e1a28',
    name: 'Origami Crane',
    slug: 'origami-crane',
    rarity: 'Legendary',
    image: '/images/avatars/premium-pro/origami-crane.svg',
    signatureColor: '#F59E0B',
    glowColor: 'rgba(245, 158, 11, 0.5)',
    borderColor: '#FCD34D',
  },
  {
    id: 'https://api.dicebear.com/9.x/micah/svg?seed=ChronosArtisan&backgroundColor=1d150e',
    name: 'Bioluminescent Jelly',
    slug: 'bioluminescent-jelly',
    rarity: 'Legendary',
    image: '/images/avatars/premium-pro/bioluminescent-jelly.svg',
    signatureColor: '#22D3EE',
    glowColor: 'rgba(34, 211, 238, 0.5)',
    borderColor: '#67E8F9',
  },
  {
    id: 'https://api.dicebear.com/9.x/lorelei/svg?seed=NebulaNomad&backgroundColor=161024',
    name: 'Crystal Phoenix',
    slug: 'crystal-phoenix',
    rarity: 'Legendary',
    image: '/images/avatars/premium-pro/crystal-phoenix.svg',
    signatureColor: '#8B5CF6',
    glowColor: 'rgba(139, 92, 246, 0.5)',
    borderColor: '#DDD6FE',
  },
  {
    id: 'https://api.dicebear.com/9.x/lorelei/svg?seed=ArcaneLuminary&backgroundColor=14111f',
    name: 'Astral Cat',
    slug: 'astral-cat',
    rarity: 'Legendary',
    image: '/images/avatars/premium-pro/astral-cat.svg',
    signatureColor: '#E11D48',
    glowColor: 'rgba(225, 29, 72, 0.5)',
    borderColor: '#FDA4AF',
  },
  {
    id: 'https://api.dicebear.com/9.x/shapes/svg?seed=AuroraCartographer&backgroundColor=0f1d24',
    name: 'Morpho Butterfly',
    slug: 'morpho-butterfly',
    rarity: 'Legendary',
    image: '/images/avatars/premium-pro/morpho-butterfly.svg',
    signatureColor: '#14B8A6',
    glowColor: 'rgba(20, 184, 166, 0.5)',
    borderColor: '#5EEAD4',
  },
];

export const PREMIUM_AVATAR_MAP: Record<string, PremiumAvatarCollectible> = Object.fromEntries(
  PREMIUM_COLLECTIBLES.flatMap((c) => [
    [c.id, c],
    [c.image, c],
    [c.slug, c],
  ])
);

export const VAULT_CATEGORIES: {
  name: string;
  isPremium?: boolean;
  badge?: string;
  avatars: string[];
}[] = [
  {
    name: 'PREMIUM',
    isPremium: true,
    avatars: PREMIUM_COLLECTIBLES.map((c) => c.id),
  },
  {
    name: 'CLASSIC ELITE',
    avatars: [
      'https://api.dicebear.com/9.x/adventurer/svg?seed=RoninScholar&backgroundColor=181116',
      'https://api.dicebear.com/9.x/adventurer/svg?seed=VerdantAlchemist&backgroundColor=0d1f18',
      'https://api.dicebear.com/9.x/adventurer/svg?seed=Grandmaster&backgroundColor=28190e',
      'https://api.dicebear.com/9.x/adventurer/svg?seed=Celestial&backgroundColor=0e2329',
      'https://api.dicebear.com/9.x/adventurer/svg?seed=NeonArchivist&backgroundColor=0d1a22',
      'https://api.dicebear.com/9.x/adventurer/svg?seed=ValkyriePrime&backgroundColor=1c1526',
      'https://api.dicebear.com/9.x/bottts-neutral/svg?seed=ApexCore&backgroundColor=1a1a2e',
      'https://api.dicebear.com/9.x/shapes/svg?seed=GoldenSigil&backgroundColor=2b1e09',
      'https://api.dicebear.com/9.x/micah/svg?seed=ChronoLord&backgroundColor=1c1328',
      'https://api.dicebear.com/9.x/lorelei/svg?seed=AstralWeaver&backgroundColor=111326',
      'https://api.dicebear.com/9.x/adventurer/svg?seed=PhantomBlade&backgroundColor=151824',
      'https://api.dicebear.com/9.x/shapes/svg?seed=StarlightCrown&backgroundColor=251b0d',
    ],
  },
  {
    name: 'SCHOLARS & ARCHIVISTS',
    avatars: [
      'https://api.dicebear.com/9.x/micah/svg?seed=Sage1',
      'https://api.dicebear.com/9.x/micah/svg?seed=Cipher',
      'https://api.dicebear.com/9.x/micah/svg?seed=Aura',
      'https://api.dicebear.com/9.x/micah/svg?seed=Raven',
      'https://api.dicebear.com/9.x/micah/svg?seed=Atlas',
      'https://api.dicebear.com/9.x/micah/svg?seed=Zenith',
      'https://api.dicebear.com/9.x/micah/svg?seed=Orion',
      'https://api.dicebear.com/9.x/micah/svg?seed=Lyra',
      'https://api.dicebear.com/9.x/micah/svg?seed=Kaelen',
      'https://api.dicebear.com/9.x/micah/svg?seed=Nova',
      'https://api.dicebear.com/9.x/micah/svg?seed=Vesper',
      'https://api.dicebear.com/9.x/micah/svg?seed=Rowan',
    ],
  },
  {
    name: 'ADVENTURERS & STRATEGISTS',
    avatars: [
      'https://api.dicebear.com/9.x/adventurer/svg?seed=Alchemist',
      'https://api.dicebear.com/9.x/adventurer/svg?seed=Novelist',
      'https://api.dicebear.com/9.x/adventurer/svg?seed=Tactician',
      'https://api.dicebear.com/9.x/adventurer/svg?seed=Oracle',
      'https://api.dicebear.com/9.x/adventurer/svg?seed=Vanguard',
      'https://api.dicebear.com/9.x/adventurer/svg?seed=Chronos',
      'https://api.dicebear.com/9.x/adventurer/svg?seed=Shinobi',
      'https://api.dicebear.com/9.x/adventurer/svg?seed=Sorcerer',
      'https://api.dicebear.com/9.x/adventurer/svg?seed=Paladin',
      'https://api.dicebear.com/9.x/adventurer/svg?seed=Ranger',
      'https://api.dicebear.com/9.x/adventurer/svg?seed=Glitch',
      'https://api.dicebear.com/9.x/adventurer/svg?seed=Explorer',
    ],
  },
  {
    name: 'CYBERNETIC COGNITION',
    avatars: [
      'https://api.dicebear.com/9.x/bottts-neutral/svg?seed=QuantumCore',
      'https://api.dicebear.com/9.x/bottts-neutral/svg?seed=CyberZen',
      'https://api.dicebear.com/9.x/bottts-neutral/svg?seed=NeuroByte',
      'https://api.dicebear.com/9.x/bottts-neutral/svg?seed=EchoProtocol',
      'https://api.dicebear.com/9.x/bottts-neutral/svg?seed=MatrixSoul',
      'https://api.dicebear.com/9.x/bottts-neutral/svg?seed=Axiom',
    ],
  },
  {
    name: 'MINIMALIST SIGILS',
    avatars: [
      'https://api.dicebear.com/9.x/shapes/svg?seed=Focus',
      'https://api.dicebear.com/9.x/shapes/svg?seed=Catalyst',
      'https://api.dicebear.com/9.x/shapes/svg?seed=Vector',
      'https://api.dicebear.com/9.x/shapes/svg?seed=Prism',
      'https://api.dicebear.com/9.x/shapes/svg?seed=Eclipse',
      'https://api.dicebear.com/9.x/shapes/svg?seed=NexusOrbit',
      'https://api.dicebear.com/9.x/shapes/svg?seed=Hypercube',
      'https://api.dicebear.com/9.x/shapes/svg?seed=Monolith',
    ],
  },
];

// Flat list of all available app avatars for fast lookup
export const ALL_APP_AVATARS: string[] = Array.from(
  new Set([
    ...PRESET_AVATARS,
    ...VAULT_CATEGORIES.flatMap((c) => c.avatars),
  ])
);

/**
 * Checks whether an avatar URL is an authentic in-app avatar.
 * Returns false for any external Google OAuth profile pictures (e.g. googleusercontent.com).
 */
export function isAppAvatar(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (trimmed.length === 0) return false;

  // Explicitly disallow any Google profile picture domains
  if (
    trimmed.includes('googleusercontent.com') ||
    trimmed.includes('google.com') ||
    trimmed.includes('gstatic.com') ||
    trimmed.includes('ggpht.com')
  ) {
    return false;
  }

  // Allowed: Dicebear SVG URLs or local in-app asset paths
  if (trimmed.startsWith('https://api.dicebear.com/')) {
    return true;
  }
  if (trimmed.startsWith('/') || trimmed.startsWith('data:image/svg+xml')) {
    return true;
  }

  return false;
}

/**
 * Generates a deterministic preset avatar from a username or user ID seed,
 * ensuring new users get a consistent in-app avatar upon first login.
 */
export function getDeterministicDefaultAvatar(identifier?: string): string {
  if (!identifier || identifier.trim().length === 0) {
    return PRESET_AVATARS[0];
  }
  let hash = 0;
  for (let i = 0; i < identifier.length; i++) {
    hash = identifier.charCodeAt(i) + ((hash << 5) - hash);
  }
  const index = Math.abs(hash) % PRESET_AVATARS.length;
  return PRESET_AVATARS[index];
}

/**
 * Safely resolves an avatar for any user:
 * - Premium collectibles: returns the local artwork image path.
 * - Free avatars: returns the local artwork path from FREE_AVATAR_IMAGE_MAP if available,
 *   otherwise returns the DiceBear URL as a graceful fallback.
 * - Google account avatars or invalid/empty: returns a deterministic in-app preset avatar.
 */
export function resolveAppAvatar(url?: string | null, seed?: string): string {
  if (url && typeof url === 'string') {
    const trimmed = url.trim();
    if (trimmed.length > 0 && isAppAvatar(trimmed)) {
      const resolved = resolveAvatarImage(trimmed);
      if (resolved && resolved.startsWith('/')) {
        return resolved;
      }
      return trimmed;
    }
  }
  const defaultId = getDeterministicDefaultAvatar(seed);
  return resolveAvatarImage(defaultId);
}

