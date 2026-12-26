import React from 'react';

export function HomeWaveBackground() {
  return (
    <svg
      aria-hidden="true"
      className="pointer-events-none select-none absolute inset-0 w-full h-full opacity-55"
      viewBox="0 0 430 932"
      preserveAspectRatio="xMidYMid slice"
      fill="none"
    >
      {/* Top-right sweeping fine wave lines */}
      <g stroke="#b8cde0" strokeWidth="0.7" opacity="0.7">
        <path d="M210 -20 C260 110, 340 160, 460 120" />
        <path d="M225 -20 C272 120, 348 175, 460 142" />
        <path d="M240 -20 C284 130, 356 190, 460 164" />
        <path d="M255 -20 C296 140, 364 205, 460 186" />
        <path d="M270 -20 C308 150, 372 220, 460 208" />
        <path d="M285 -20 C320 160, 380 235, 460 230" />
        <path d="M180 240 C260 210, 350 240, 460 320" />
        <path d="M190 258 C270 226, 355 256, 460 338" />
        <path d="M200 276 C280 242, 360 272, 460 356" />
        <path d="M210 294 C290 258, 365 288, 460 374" />
      </g>
      {/* Bottom-left subtle sweeping wave lines */}
      <g stroke="#c4d6e8" strokeWidth="0.7" opacity="0.65">
        <path d="M-30 680 C70 720, 140 810, 175 950" />
        <path d="M-30 700 C78 740, 148 825, 192 950" />
        <path d="M-30 720 C86 760, 156 840, 210 950" />
        <path d="M-30 740 C94 780, 164 855, 228 950" />
        <path d="M-30 820 C80 800, 190 830, 310 950" />
        <path d="M-30 842 C90 822, 200 852, 330 950" />
      </g>
      {/* Tiny geometric network dots */}
      <circle cx="372" cy="148" r="2.5" fill="#9cc8df" opacity="0.5" />
      <circle cx="404" cy="216" r="2" fill="#8fb8e6" opacity="0.45" />
      <circle cx="44" cy="838" r="2.2" fill="#9cc8df" opacity="0.45" />
      <circle cx="118" cy="884" r="1.8" fill="#a8b6e6" opacity="0.45" />
    </svg>
  );
}

export function MenuGradientIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="menuTop" x1="3" y1="6" x2="21" y2="6" gradientUnits="userSpaceOnUse">
          <stop stopColor="#EC649E" />
          <stop offset="1" stopColor="#F8A36D" />
        </linearGradient>
        <linearGradient id="menuMid" x1="3" y1="12" x2="21" y2="12" gradientUnits="userSpaceOnUse">
          <stop stopColor="#855FF4" />
          <stop offset="1" stopColor="#4A8DF8" />
        </linearGradient>
        <linearGradient id="menuBot" x1="3" y1="18" x2="21" y2="18" gradientUnits="userSpaceOnUse">
          <stop stopColor="#26C6B4" />
          <stop offset="1" stopColor="#58AEFA" />
        </linearGradient>
      </defs>
      <rect x="3" y="5" width="18" height="3" rx="1.5" fill="url(#menuTop)" />
      <rect x="3" y="10.5" width="18" height="3" rx="1.5" fill="url(#menuMid)" />
      <rect x="3" y="16" width="18" height="3" rx="1.5" fill="url(#menuBot)" />
    </svg>
  );
}

export function MailGradientIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="mailGrad" x1="3" y1="5" x2="21" y2="19" gradientUnits="userSpaceOnUse">
          <stop stopColor="#F66B7A" />
          <stop offset="0.52" stopColor="#A964E8" />
          <stop offset="1" stopColor="#4B7BF5" />
        </linearGradient>
      </defs>
      <rect x="2.5" y="4.5" width="19" height="15" rx="3.2" fill="url(#mailGrad)" />
      <path
        d="M4.5 7.2L11.2 12.2C11.68 12.56 12.32 12.56 12.8 12.2L19.5 7.2"
        stroke="#FFFFFF"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function ShareGradientIcon() {
  return (
    <svg width="23" height="23" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="shareGrad" x1="4" y1="4" x2="20" y2="20" gradientUnits="userSpaceOnUse">
          <stop stopColor="#12C4B2" />
          <stop offset="1" stopColor="#2E86F5" />
        </linearGradient>
      </defs>
      <path
        d="M16.2 6.8L8.1 11.4M8.1 12.6L16.2 17.2"
        stroke="url(#shareGrad)"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <circle cx="18" cy="5.8" r="3" fill="url(#shareGrad)" />
      <circle cx="6.2" cy="12" r="3" fill="url(#shareGrad)" />
      <circle cx="18" cy="18.2" r="3" fill="url(#shareGrad)" />
    </svg>
  );
}

export function GearGradientIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="gearGrad" x1="3" y1="3" x2="21" y2="21" gradientUnits="userSpaceOnUse">
          <stop stopColor="#9456F5" />
          <stop offset="0.55" stopColor="#D35C9B" />
          <stop offset="1" stopColor="#F58D65" />
        </linearGradient>
      </defs>
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M10.4 2.5C10.9 2.2 13.1 2.2 13.6 2.5L14.2 4.8C14.8 5 15.4 5.3 15.9 5.7L18 4.6C18.5 4.8 20.1 6.4 20.3 6.9L19.1 8.9C19.5 9.5 19.8 10.1 19.9 10.7L22.2 11.3C22.4 11.8 22.4 14 22.1 14.5L19.8 15.1C19.6 15.7 19.3 16.3 18.9 16.8L20 18.9C19.8 19.4 18.2 21 17.7 21.2L15.7 20C15.1 20.4 14.5 20.7 13.9 20.8L13.3 23.1C12.8 23.3 10.6 23.3 10.1 23L9.5 20.7C8.9 20.5 8.3 20.2 7.8 19.8L5.7 20.9C5.2 20.7 3.6 19.1 3.4 18.6L4.6 16.6C4.2 16 3.9 15.4 3.8 14.8L1.5 14.2C1.3 13.7 1.3 11.5 1.6 11L3.9 10.4C4.1 9.8 4.4 9.2 4.8 8.7L3.7 6.6C3.9 6.1 5.5 4.5 6 4.3L8 5.5C8.6 5.1 9.2 4.8 9.8 4.7L10.4 2.5ZM12 9.2C10.1 9.2 8.6 10.7 8.6 12.6C8.6 14.5 10.1 16 12 16C13.9 16 15.4 14.5 15.4 12.6C15.4 10.7 13.9 9.2 12 9.2Z"
        fill="url(#gearGrad)"
        transform="translate(0 -0.8) scale(0.98)"
      />
    </svg>
  );
}

export function SageCircuitMark({ size = 46 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true" className="shrink-0">
      <defs>
        <linearGradient id="sageMarkGrad" x1="8" y1="8" x2="56" y2="56" gradientUnits="userSpaceOnUse">
          <stop stopColor="#4F46E5" />
          <stop offset="0.38" stopColor="#26A2EA" />
          <stop offset="0.72" stopColor="#2AD0A7" />
          <stop offset="1" stopColor="#F59E85" />
        </linearGradient>
      </defs>
      {/* Outer circuit S ribbon */}
      <path
        d="M44 16.5C40.5 12.5 34.5 11 28.5 12.5C21 14.5 16.5 20 17.5 26C18.5 32 25 33.8 32 35C39 36.2 44.5 38.5 44.5 44C44.5 49.5 39 53 31 53C24 53 19 50.2 16 46.5"
        stroke="url(#sageMarkGrad)"
        strokeWidth="4.2"
        strokeLinecap="round"
      />
      <path
        d="M47 21C42.8 16.8 35.8 15.5 29.8 17C24.4 18.4 21.8 21.6 22.3 25C22.8 28.4 27 29.8 33 30.8C41.8 32.3 49.2 35.6 49.2 43.8C49.2 51.8 41.2 57.2 31 57.2C22.5 57.2 15.5 53.5 12.5 48.2"
        stroke="url(#sageMarkGrad)"
        strokeWidth="2.4"
        strokeLinecap="round"
        opacity="0.88"
      />
      {/* Circuit endpoint nodes */}
      <circle cx="47.5" cy="19.5" r="3.4" fill="#2BC2C8" stroke="#FFFFFF" strokeWidth="1.2" />
      <circle cx="14.2" cy="46.2" r="3.4" fill="#4B66E8" stroke="#FFFFFF" strokeWidth="1.2" />
      <circle cx="49" cy="12.5" r="2.2" fill="#2ACFB2" />
      <circle cx="12.5" cy="39" r="2.2" fill="#3B82F6" />
      <path d="M44 16.5L48 13.5" stroke="#2ACFB2" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M16 42L13.5 39.8" stroke="#3B82F6" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

export function SageAiTileIcon({ size = 48 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 80 80" fill="none" aria-hidden="true">
      <defs>
        <radialGradient id="aiOrbGlow" cx="50%" cy="45%" r="55%">
          <stop stopColor="#FFFFFF" stopOpacity="0.95" />
          <stop offset="0.45" stopColor="#8DE9FF" stopOpacity="0.85" />
          <stop offset="1" stopColor="#2A7BFF" stopOpacity="0.15" />
        </radialGradient>
        <linearGradient id="aiRing1" x1="12" y1="18" x2="68" y2="62" gradientUnits="userSpaceOnUse">
          <stop stopColor="#5CF0FF" />
          <stop offset="0.5" stopColor="#A794FF" />
          <stop offset="1" stopColor="#FF97CE" />
        </linearGradient>
        <linearGradient id="aiRing2" x1="68" y1="18" x2="12" y2="62" gradientUnits="userSpaceOnUse">
          <stop stopColor="#65F5DF" />
          <stop offset="1" stopColor="#8BB4FF" />
        </linearGradient>
      </defs>
      <circle cx="40" cy="40" r="24" fill="url(#aiOrbGlow)" opacity="0.55" />
      <ellipse cx="40" cy="40" rx="28" ry="12" transform="rotate(-28 40 40)" stroke="url(#aiRing1)" strokeWidth="2.8" />
      <ellipse cx="40" cy="40" rx="28" ry="12" transform="rotate(28 40 40)" stroke="url(#aiRing2)" strokeWidth="2.8" />
      <ellipse cx="40" cy="40" rx="13" ry="26" stroke="#7AEBFF" strokeWidth="2.2" opacity="0.85" />
      <circle cx="40" cy="40" r="14" fill="url(#aiOrbGlow)" stroke="#FFFFFF" strokeWidth="2" />
      <text
        x="40"
        y="46.5"
        textAnchor="middle"
        fill="#FFFFFF"
        fontSize="19"
        fontWeight="800"
        fontFamily="Plus Jakarta Sans, sans-serif"
      >
        S
      </text>
      {/* Accent spark stars matching reference icon */}
      <path d="M18 22L19.6 25.4L23 27L19.6 28.6L18 32L16.4 28.6L13 27L16.4 25.4L18 22Z" fill="#7BF5FF" />
      <path d="M63 17L64.8 21L68.8 22.8L64.8 24.6L63 28.6L61.2 24.6L57.2 22.8L61.2 21L63 17Z" fill="#FFB2DB" />
      <path d="M61 54L62.2 56.6L64.8 57.8L62.2 59L61 61.6L59.8 59L57.2 57.8L59.8 56.6L61 54Z" fill="#8BF3FF" />
      <path d="M21 55L22.2 57.4L24.6 58.6L22.2 59.8L21 62.2L19.8 59.8L17.4 58.6L19.8 57.4L21 55Z" fill="#FF9ED2" />
    </svg>
  );
}

export function TasksTileIcon({ size = 46 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 80 80" fill="none" aria-hidden="true">
      <rect x="20" y="18" width="40" height="49" rx="7" fill="#E8805B" opacity="0.55" transform="translate(0 3)" />
      <rect x="20" y="16" width="40" height="49" rx="6.5" fill="#FDE7D2" stroke="#F3A67D" strokeWidth="1.5" />
      <rect x="24" y="21" width="32" height="40" rx="4" fill="#FFF9F3" />
      {/* Clipboard clip */}
      <path d="M32 14C32 11.8 33.8 10 36 10H44C46.2 10 48 11.8 48 14V18H32V14Z" fill="#FDE2C4" stroke="#E89A6C" strokeWidth="1.4" />
      <circle cx="40" cy="14" r="1.9" fill="#FF8C5A" />
      {/* 3 checkmarks + lines */}
      <path d="M28.5 31L31.2 33.6L36 28.6" stroke="#F2725C" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="39" y="30" width="13" height="3.2" rx="1.6" fill="#F8AD7E" />
      <path d="M28.5 41L31.2 43.6L36 38.6" stroke="#F2725C" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="39" y="40" width="13" height="3.2" rx="1.6" fill="#F8AD7E" />
      <path d="M28.5 51L31.2 53.6L36 48.6" stroke="#F2725C" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="39" y="50" width="13" height="3.2" rx="1.6" fill="#F8AD7E" />
    </svg>
  );
}

export function WorkspaceTileIcon({ size = 48 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 80 80" fill="none" aria-hidden="true">
      {/* Subtle circular collaboration arrows */}
      <path d="M22 28C25.5 21.5 32.2 17 40 17C47.8 17 54.5 21.5 58 28" stroke="#BDFBF2" strokeWidth="2.2" strokeLinecap="round" opacity="0.8" />
      <path d="M58 52C54.5 58.5 47.8 63 40 63C32.2 63 25.5 58.5 22 52" stroke="#BDFBF2" strokeWidth="2.2" strokeLinecap="round" opacity="0.8" />
      {/* Center round table */}
      <ellipse cx="40" cy="41.5" rx="17" ry="10.5" fill="#9AF0FF" stroke="#FFFFFF" strokeWidth="1.5" opacity="0.9" />
      <ellipse cx="40" cy="39.5" rx="17" ry="9.5" fill="#E6FCFF" />
      {/* Top leader (warm orange) */}
      <circle cx="40" cy="18" r="5" fill="#FFAB6B" />
      <path d="M32 30C32 25.5 35.6 23.5 40 23.5C44.4 23.5 48 25.5 48 30V33H32V30Z" fill="#FF8C54" />
      {/* Left member (sky blue) */}
      <circle cx="17.5" cy="33" r="4.6" fill="#7CE4FF" />
      <path d="M10.5 47C10.5 42.2 14 39.5 18 39.5C22 39.5 24.5 41.8 25 45.8L22.5 50H10.5V47Z" fill="#32AEF7" />
      {/* Right member (mint green) */}
      <circle cx="62.5" cy="33" r="4.6" fill="#B5F58E" />
      <path d="M55 45.8C55.5 41.8 58 39.5 62 39.5C66 39.5 69.5 42.2 69.5 47V50H57.5L55 45.8Z" fill="#46D693" />
      {/* Front member (aqua blue) */}
      <circle cx="40" cy="50.5" r="5.3" fill="#B8F3FF" />
      <path d="M30 64C30 58.6 34.4 56 40 56C45.6 56 50 58.6 50 64V66H30V64Z" fill="#2A9AF2" />
    </svg>
  );
}

export function UserGuideTileIcon({ size = 46 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 80 80" fill="none" aria-hidden="true">
      {/* Book cover base */}
      <path d="M13 24L40 28.5L67 24V58L40 63L13 58V24Z" fill="#9A88FF" stroke="#E0DAFF" strokeWidth="1.5" />
      {/* Left open page */}
      <path d="M16 21C24 20.5 33 22 40 26V57C33 53.5 24 52 16 52.8V21Z" fill="#FFFFFF" />
      {/* Right open page */}
      <path d="M64 21C56 20.5 47 22 40 26V57C47 53.5 56 52 64 52.8V21Z" fill="#F2F0FF" />
      {/* Bookmark tab left */}
      <rect x="21" y="25.5" width="7" height="11" rx="1.2" fill="#7BA0FF" />
      {/* Page text lines */}
      <rect x="21" y="40" width="13" height="2.4" rx="1.2" fill="#C4B9F8" />
      <rect x="21" y="45" width="11" height="2.4" rx="1.2" fill="#C4B9F8" />
      <rect x="45.5" y="28" width="13" height="2.4" rx="1.2" fill="#B6A8F5" />
      <rect x="45.5" y="33.5" width="13" height="2.4" rx="1.2" fill="#B6A8F5" />
      <rect x="45.5" y="39" width="11" height="2.4" rx="1.2" fill="#B6A8F5" />
      <rect x="45.5" y="44.5" width="12.5" height="2.4" rx="1.2" fill="#B6A8F5" />
      {/* Spine fold */}
      <path d="M40 26V57.5" stroke="#8C7CEB" strokeWidth="1.8" />
    </svg>
  );
}

export function BinanceTileIcon({ size = 48 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 80 80" fill="none" aria-hidden="true">
      <defs>
        <radialGradient id="coinGold" cx="38%" cy="32%" r="68%">
          <stop stopColor="#FFF699" />
          <stop offset="0.52" stopColor="#F5C02E" />
          <stop offset="1" stopColor="#D7890E" />
        </radialGradient>
      </defs>
      <circle cx="40" cy="40" r="27" fill="url(#coinGold)" stroke="#FFF29C" strokeWidth="2.5" />
      <circle cx="40" cy="40" r="22.5" fill="none" stroke="#B8710B" strokeWidth="1.3" opacity="0.55" />
      {/* Subtle circuit accents around coin */}
      <path d="M22 40H18M62 40H58M40 20V17M40 63V60" stroke="#A66509" strokeWidth="1.5" strokeLinecap="round" opacity="0.5" />
      <path d="M26 26L29 29M54 26L51 29M26 54L29 51M54 54L51 51" stroke="#A66509" strokeWidth="1.4" strokeLinecap="round" opacity="0.45" />
      {/* Dollar / token emblem */}
      <text
        x="40"
        y="50.5"
        textAnchor="middle"
        fill="#FCE37A"
        stroke="#B8710B"
        strokeWidth="1.3"
        fontSize="34"
        fontWeight="800"
        fontFamily="Plus Jakarta Sans, sans-serif"
      >
        $
      </text>
    </svg>
  );
}

export function NetworkTileIcon({ size = 48 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 80 80" fill="none" aria-hidden="true">
      {/* Connecting graph lines */}
      <g stroke="#FFFFFF" strokeWidth="1.8" opacity="0.72">
        <line x1="40" y1="16" x2="40" y2="64" />
        <line x1="18" y1="28" x2="62" y2="52" />
        <line x1="62" y1="28" x2="18" y2="52" />
        <line x1="40" y1="16" x2="62" y2="28" />
        <line x1="62" y1="28" x2="62" y2="52" />
        <line x1="62" y1="52" x2="40" y2="64" />
        <line x1="40" y1="64" x2="18" y2="52" />
        <line x1="18" y1="52" x2="18" y2="28" />
        <line x1="18" y1="28" x2="40" y2="16" />
      </g>
      {/* Orbit nodes */}
      <circle cx="40" cy="16" r="4.5" fill="#9DE3FF" stroke="#FFFFFF" strokeWidth="1.4" />
      <circle cx="62" cy="52" r="4.5" fill="#FFA898" stroke="#FFFFFF" strokeWidth="1.4" />
      <circle cx="18" cy="28" r="4.5" fill="#F9B8FF" stroke="#FFFFFF" strokeWidth="1.4" />
      <circle cx="40" cy="64" r="4.5" fill="#FFC58D" stroke="#FFFFFF" strokeWidth="1.4" />
      {/* Mini person node top-right */}
      <circle cx="62" cy="28" r="7.5" fill="#F5A68E" stroke="#FFFFFF" strokeWidth="1.4" />
      <circle cx="62" cy="26.2" r="2.2" fill="#FFFFFF" />
      <path d="M58.3 32C58.8 29.8 60.2 29 62 29C63.8 29 65.2 29.8 65.7 32" stroke="#FFFFFF" strokeWidth="1.5" strokeLinecap="round" />
      {/* Mini person node bottom-left */}
      <circle cx="18" cy="52" r="7.5" fill="#A79EFF" stroke="#FFFFFF" strokeWidth="1.4" />
      <circle cx="18" cy="50.2" r="2.2" fill="#FFFFFF" />
      <path d="M14.3 56C14.8 53.8 16.2 53 18 53C19.8 53 21.2 53.8 21.7 56" stroke="#FFFFFF" strokeWidth="1.5" strokeLinecap="round" />
      {/* Central user node */}
      <circle cx="40" cy="40" r="12.5" fill="#FFFFFF" opacity="0.28" />
      <circle cx="40" cy="40" r="9.5" fill="#FFFFFF" />
      <circle cx="40" cy="37.2" r="3.2" fill="#D557A7" />
      <path d="M33.8 45.2C34.5 41.8 36.8 40.5 40 40.5C43.2 40.5 45.5 41.8 46.2 45.2" fill="#D557A7" />
    </svg>
  );
}

export function DockMessageIcon({ size = 31 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 28 28" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="dockMsgGrad" x1="3" y1="4" x2="24" y2="23" gradientUnits="userSpaceOnUse">
          <stop stopColor="#4F9CF9" />
          <stop offset="1" stopColor="#2664EC" />
        </linearGradient>
      </defs>
      <path
        d="M14 4C8.2 4 3.5 8 3.5 13C3.5 15.6 4.8 17.9 6.9 19.6L5.8 23.8L10.3 21.6C11.5 21.9 12.7 22.1 14 22.1C19.8 22.1 24.5 18 24.5 13C24.5 8 19.8 4 14 4Z"
        fill="url(#dockMsgGrad)"
      />
      <circle cx="9.6" cy="13.1" r="1.5" fill="#FFFFFF" />
      <circle cx="14" cy="13.1" r="1.5" fill="#FFFFFF" />
      <circle cx="18.4" cy="13.1" r="1.5" fill="#FFFFFF" />
    </svg>
  );
}

export function DockBroadcastIcon({ size = 31 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 28 28" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="dockBroadGrad" x1="4" y1="6" x2="24" y2="23" gradientUnits="userSpaceOnUse">
          <stop stopColor="#944BF5" />
          <stop offset="1" stopColor="#6B3EE8" />
        </linearGradient>
      </defs>
      <circle cx="14" cy="13.2" r="2.5" fill="url(#dockBroadGrad)" />
      <path d="M14 15.7L11.5 23.5M14 15.7L16.5 23.5M12.3 20.5H15.7" stroke="url(#dockBroadGrad)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M9.8 17.2C7.8 15.2 7.8 11.2 9.8 9.2" stroke="url(#dockBroadGrad)" strokeWidth="2" strokeLinecap="round" />
      <path d="M18.2 17.2C20.2 15.2 20.2 11.2 18.2 9.2" stroke="url(#dockBroadGrad)" strokeWidth="2" strokeLinecap="round" />
      <path d="M6.4 20.2C2.8 16.5 2.8 9.9 6.4 6.2" stroke="url(#dockBroadGrad)" strokeWidth="2" strokeLinecap="round" />
      <path d="M21.6 20.2C25.2 16.5 25.2 9.9 21.6 6.2" stroke="url(#dockBroadGrad)" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function DockFilesIcon({ size = 31 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 28 28" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="dockFileBack" x1="4" y1="6" x2="20" y2="18" gradientUnits="userSpaceOnUse">
          <stop stopColor="#FDD162" />
          <stop offset="1" stopColor="#F5A63B" />
        </linearGradient>
        <linearGradient id="dockFileFront" x1="6" y1="11" x2="24" y2="23" gradientUnits="userSpaceOnUse">
          <stop stopColor="#9EDAFD" />
          <stop offset="1" stopColor="#43A3F5" />
        </linearGradient>
      </defs>
      <path d="M3.5 8.5C3.5 7.1 4.6 6 6 6H11.2L13.5 8.5H21.5C22.9 8.5 24 9.6 24 11V20.5C24 21.9 22.9 23 21.5 23H6C4.6 23 3.5 21.9 3.5 20.5V8.5Z" fill="url(#dockFileBack)" />
      <path d="M6 12.2C6.4 11.4 7.2 11 8.1 11H23.2C24.5 11 25.4 12.2 25 13.5L22.8 21.2C22.5 22.3 21.5 23 20.4 23H5.5C4.2 23 3.3 21.8 3.7 20.5L6 12.2Z" fill="url(#dockFileFront)" />
    </svg>
  );
}

export function DockExcelIcon({ size = 31 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 28 28" fill="none" aria-hidden="true">
      <rect x="11" y="5" width="13.5" height="18" rx="2.2" fill="#FFFFFF" stroke="#228B54" strokeWidth="1.6" />
      <path d="M11 10.5H24.5M11 16H24.5M18.2 5V23" stroke="#228B54" strokeWidth="1.3" opacity="0.7" />
      <rect x="3.5" y="6.8" width="12.5" height="14.4" rx="2.2" fill="#1F8A4D" />
      <path d="M7.2 10.5L12.3 17.5M12.3 10.5L7.2 17.5" stroke="#FFFFFF" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
}

export function DockHomeIcon({ size = 31 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 28 28" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="dockHomeRoof" x1="4" y1="4" x2="24" y2="15" gradientUnits="userSpaceOnUse">
          <stop stopColor="#268BF2" />
          <stop offset="1" stopColor="#5EC4FA" />
        </linearGradient>
        <linearGradient id="dockHomeBody" x1="6" y1="12" x2="22" y2="24" gradientUnits="userSpaceOnUse">
          <stop stopColor="#65B8FB" />
          <stop offset="0.58" stopColor="#BCE1EC" />
          <stop offset="1" stopColor="#F5CA68" />
        </linearGradient>
      </defs>
      <path d="M6.5 13V21.5C6.5 22.6 7.4 23.5 8.5 23.5H19.5C20.6 23.5 21.5 22.6 21.5 21.5V13L14 6.5L6.5 13Z" fill="url(#dockHomeBody)" />
      <path d="M3.5 13.5L13.1 5.2C13.6 4.8 14.4 4.8 14.9 5.2L24.5 13.5" stroke="url(#dockHomeRoof)" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="11.8" y="16.5" width="4.4" height="7" rx="1" fill="#FFFFFF" opacity="0.92" />
    </svg>
  );
}
