import React, { useId } from "react";

const ASPECT_RATIO = 3.55;

export default function PeerOrbitWordmark({ height = 24, className = "" }) {
  const uid = useId().replace(/:/g, "");
  const width = Math.round(height * ASPECT_RATIO);

  return (
    <svg
      width={width}
      height={height}
      viewBox="0 0 355 100"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      role="img"
      aria-label="PeerOrbit"
      draggable={false}
      onContextMenu={(e) => e.preventDefault()}
      style={{
        display: "inline-block",
        width,
        height,
        flexShrink: 0,
        userSelect: "none",
        WebkitUserSelect: "none",
        WebkitTouchCallout: "none",
        WebkitUserDrag: "none",
        pointerEvents: "none",
        shapeRendering: "geometricPrecision",
        textRendering: "geometricPrecision",
      }}
    >
      <defs>
        {/* 3D Electric Blue -> Royal Violet -> Orchid Ribbon for P */}
        <linearGradient id={`${uid}-p-stem`} x1="8" y1="88" x2="28" y2="14" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#1B5CFF" />
          <stop offset="48%" stopColor="#4F46FF" />
          <stop offset="100%" stopColor="#9B3EFF" />
        </linearGradient>
        <linearGradient id={`${uid}-p-bowl`} x1="12" y1="22" x2="68" y2="54" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#8A3CFF" />
          <stop offset="48%" stopColor="#D946EF" />
          <stop offset="100%" stopColor="#5B4BFF" />
        </linearGradient>
        <linearGradient id={`${uid}-p-twist`} x1="10" y1="68" x2="62" y2="38" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#1D7CFF" />
          <stop offset="45%" stopColor="#8B5CF6" />
          <stop offset="100%" stopColor="#F0ABFC" />
        </linearGradient>

        {/* Flowing infinity ribbon from 'eer' into Golden 'O' */}
        <linearGradient id={`${uid}-bridge`} x1="138" y1="82" x2="196" y2="26" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#1E40FF" />
          <stop offset="35%" stopColor="#9333EA" />
          <stop offset="68%" stopColor="#F43F9E" />
          <stop offset="100%" stopColor="#FFBE2E" />
        </linearGradient>

        {/* Lustrous 3D Metallic Gold 'O' Ring */}
        <linearGradient id={`${uid}-gold-main`} x1="176" y1="22" x2="236" y2="82" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFF099" />
          <stop offset="32%" stopColor="#FFC837" />
          <stop offset="68%" stopColor="#FF9D1C" />
          <stop offset="100%" stopColor="#D97208" />
        </linearGradient>
        <linearGradient id={`${uid}-gold-hi`} x1="184" y1="26" x2="232" y2="62" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.9" />
          <stop offset="45%" stopColor="#FFE169" stopOpacity="0.65" />
          <stop offset="100%" stopColor="#F59E0B" stopOpacity="0" />
        </linearGradient>

        {/* 4-Point Sparkle */}
        <radialGradient id={`${uid}-star`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="45%" stopColor="#FFE169" />
          <stop offset="100%" stopColor="#F59E0B" />
        </radialGradient>

        {/* Crisp subtle shadow for white text */}
        <filter id={`${uid}-shadow`} x="-10%" y="-10%" width="125%" height="125%">
          <feDropShadow dx="0" dy="1.5" stdDeviation="1.4" floodColor="#09041A" floodOpacity="0.55" />
        </filter>
        <filter id={`${uid}-star-glow`} x="-35%" y="-35%" width="170%" height="170%">
          <feGaussianBlur stdDeviation="2" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>

      {/* Stylized 3D Ribbon 'P' */}
      <g filter={`url(#${uid}-shadow)`}>
        {/* Vertical stem */}
        <path
          d="M 10 18 C 10 15.5, 12 14, 15 14 L 24 14 L 24 85 C 24 87.5, 22 89, 19.5 89 L 13 89 C 11 89, 10 87.5, 10 85.5 Z"
          fill={`url(#${uid}-p-stem)`}
        />
        {/* Upper sweeping P bowl */}
        <path
          d="M 15 14 L 39 14 C 57 14, 67 24, 67 37.5 C 67 51, 56 60, 38 60 L 24 60 L 24 47.5 L 37 47.5 C 47 47.5, 53 43.5, 53 37.5 C 53 31, 47 26.5, 37 26.5 L 15 26.5 Z"
          fill={`url(#${uid}-p-bowl)`}
        />
        {/* 3D S-ribbon twist flowing from lower stem into bowl */}
        <path
          d="M 10 71 C 10 56, 20 47.5, 36 47.5 C 48 47.5, 55 43.5, 56 36 C 59 44, 54 57.5, 36 59.5 C 25 60.5, 19 65, 19 76 L 19 89 L 13 89 C 11 89, 10 87.5, 10 85.5 Z"
          fill={`url(#${uid}-p-twist)`}
        />
        {/* Crisp top highlight edge */}
        <path
          d="M 14 17 L 39 17 C 52 17, 61 24, 62 34"
          stroke="#FFFFFF"
          strokeOpacity="0.45"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      </g>

      {/* Flowing Violet-to-Gold Infinity Ribbon under 'er' into 'O' */}
      <path
        d="M 134 79 C 145 86, 159 83, 168 69 L 179 48 C 185 37, 193 30, 204 29 L 204 41 C 196 42, 191 47, 187 55 L 176 75 C 165 92, 145 94, 130 84 Z"
        fill={`url(#${uid}-bridge)`}
      />

      {/* Crisp Pure-White 'eer' */}
      <g filter={`url(#${uid}-shadow)`} fill="#FFFFFF">
        <text
          x="65"
          y="80"
          fontFamily="'Plus Jakarta Sans', 'Inter', 'Segoe UI', system-ui, -apple-system, sans-serif"
          fontWeight="800"
          fontSize="63"
          letterSpacing="-2.2"
        >
          eer
        </text>
      </g>

      {/* Lustrous 3D Golden 'O' Ring */}
      <g filter={`url(#${uid}-shadow)`}>
        {/* Outer gold torus */}
        <path
          fillRule="evenodd"
          clipRule="evenodd"
          d="M 206 25 C 225.5 25, 240 38.5, 240 55.5 C 240 72.5, 225.5 86, 206 86 C 186.5 86, 172 72.5, 172 55.5 C 172 38.5, 186.5 25, 206 25 Z M 206 37.5 C 194.5 37.5, 185.5 45.3, 185.5 55.5 C 185.5 65.7, 194.5 73.5, 206 73.5 C 217.5 73.5, 226.5 65.7, 226.5 55.5 C 226.5 45.3, 217.5 37.5, 206 37.5 Z"
          fill={`url(#${uid}-gold-main)`}
        />
        {/* Specular upper arc highlight on the gold O */}
        <path
          d="M 183 45 C 188 33, 200 28.5, 213 30 C 224 31.5, 232 39, 234 49"
          stroke={`url(#${uid}-gold-hi)`}
          strokeWidth="3.2"
          strokeLinecap="round"
        />
        {/* Seamless violet-to-gold ribbon overlap on left side of O */}
        <path
          d="M 167 70 L 179 48 C 184 39, 192 32, 203 30.5 C 194 34, 188 41, 185 50 L 176 72 Z"
          fill={`url(#${uid}-bridge)`}
          opacity="0.92"
        />
      </g>

      {/* 4-Point Golden Sparkle above-right of 'O' */}
      <path
        d="M 239 7 L 242 16.5 L 251.5 19.5 L 242 22.5 L 239 32 L 236 22.5 L 226.5 19.5 L 236 16.5 Z"
        fill={`url(#${uid}-star)`}
        filter={`url(#${uid}-star-glow)`}
      />

      {/* Crisp Pure-White 'rbit' */}
      <g filter={`url(#${uid}-shadow)`} fill="#FFFFFF">
        <text
          x="244"
          y="80"
          fontFamily="'Plus Jakarta Sans', 'Inter', 'Segoe UI', system-ui, -apple-system, sans-serif"
          fontWeight="800"
          fontSize="63"
          letterSpacing="-2"
        >
          rbit
        </text>
      </g>
    </svg>
  );
}
