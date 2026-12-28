import React, { useId } from "react";

export default function PeerOrbitIcon({ size = 38, className = "" }) {
  const uid = useId().replace(/:/g, "");

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 120 120"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      role="img"
      aria-label="PeerOrbit"
      draggable={false}
      onContextMenu={(e) => e.preventDefault()}
      style={{
        display: "inline-block",
        width: size,
        height: size,
        flexShrink: 0,
        userSelect: "none",
        WebkitUserSelect: "none",
        WebkitTouchCallout: "none",
        WebkitUserDrag: "none",
        pointerEvents: "none",
        shapeRendering: "geometricPrecision",
      }}
    >
      <defs>
        <clipPath id={`${uid}-clip`}>
          <rect x="3" y="3" width="114" height="114" rx="28" />
        </clipPath>

        {/* Deep royal cosmic squircle background */}
        <linearGradient id={`${uid}-bg`} x1="10" y1="6" x2="110" y2="114" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#2A0B6B" />
          <stop offset="48%" stopColor="#120434" />
          <stop offset="100%" stopColor="#1B0647" />
        </linearGradient>

        {/* Outer metallic violet-to-gold rim */}
        <linearGradient id={`${uid}-border`} x1="8" y1="112" x2="112" y2="8" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#8B3DFF" />
          <stop offset="42%" stopColor="#C84BFF" />
          <stop offset="76%" stopColor="#FFB82E" />
          <stop offset="100%" stopColor="#FFE169" />
        </linearGradient>

        {/* Subtle glossy glass wave highlights */}
        <linearGradient id={`${uid}-gloss1`} x1="6" y1="6" x2="88" y2="54" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#B86BFF" stopOpacity="0.42" />
          <stop offset="55%" stopColor="#6E2CF2" stopOpacity="0.12" />
          <stop offset="100%" stopColor="#2A0B6B" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`${uid}-gloss2`} x1="112" y1="112" x2="36" y2="68" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#9A3EFF" stopOpacity="0.44" />
          <stop offset="55%" stopColor="#4B16A8" stopOpacity="0.14" />
          <stop offset="100%" stopColor="#120434" stopOpacity="0" />
        </linearGradient>

        {/* Left P ribbon: electric blue -> royal violet -> neon orchid */}
        <linearGradient id={`${uid}-p-ribbon`} x1="22" y1="90" x2="66" y2="34" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#1D7CFF" />
          <stop offset="38%" stopColor="#4B5BFF" />
          <stop offset="72%" stopColor="#A24BFF" />
          <stop offset="100%" stopColor="#E18BFF" />
        </linearGradient>

        {/* P stem inner highlight */}
        <linearGradient id={`${uid}-p-hi`} x1="22" y1="78" x2="54" y2="42" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#7AD0FF" stopOpacity="0.85" />
          <stop offset="60%" stopColor="#E6B8FF" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
        </linearGradient>

        {/* Center bridge & Right O loop: violet -> magenta -> lustrous 3D gold */}
        <linearGradient id={`${uid}-o-ribbon`} x1="48" y1="74" x2="94" y2="32" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#5D46FF" />
          <stop offset="28%" stopColor="#C44DFF" />
          <stop offset="56%" stopColor="#FF9B3D" />
          <stop offset="82%" stopColor="#FFD24A" />
          <stop offset="100%" stopColor="#FFF099" />
        </linearGradient>

        {/* Gold ring deeper rim for 3D bevel */}
        <linearGradient id={`${uid}-o-gold-deep`} x1="62" y1="36" x2="94" y2="74" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFF2A6" />
          <stop offset="45%" stopColor="#FFB71B" />
          <stop offset="100%" stopColor="#D97208" />
        </linearGradient>

        {/* Orbital swoosh arc */}
        <linearGradient id={`${uid}-orbit`} x1="16" y1="84" x2="104" y2="56" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#4B6BFF" stopOpacity="0.7" />
          <stop offset="40%" stopColor="#A66CFF" />
          <stop offset="72%" stopColor="#FFCE47" />
          <stop offset="100%" stopColor="#FF8800" />
        </linearGradient>

        {/* 4-point star sparkle */}
        <radialGradient id={`${uid}-star`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="45%" stopColor="#FFE46B" />
          <stop offset="100%" stopColor="#F59E0B" />
        </radialGradient>

        <filter id={`${uid}-glow`} x="-25%" y="-25%" width="150%" height="150%">
          <feGaussianBlur stdDeviation="2.2" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>

      {/* Clipped interior */}
      <g clipPath={`url(#${uid}-clip)`}>
        <rect x="3" y="3" width="114" height="114" rx="28" fill={`url(#${uid}-bg)`} />

        {/* Ambient cosmic glass ribbons */}
        <path
          d="M-6 26 C 24 8, 56 6, 98 18 L 98 -8 L -6 -8 Z"
          fill={`url(#${uid}-gloss1)`}
        />
        <path
          d="M-4 48 C 28 24, 62 18, 118 28 L 118 14 C 66 4, 28 10, -4 34 Z"
          fill="#8E44FF"
          fillOpacity="0.16"
        />
        <path
          d="M126 76 C 94 98, 56 108, 6 116 L 126 126 Z"
          fill={`url(#${uid}-gloss2)`}
        />
        <path
          d="M28 118 C 66 102, 98 86, 120 62 L 120 78 C 98 100, 68 114, 38 122 Z"
          fill="#A855F7"
          fillOpacity="0.18"
        />

        {/* Golden orbital swoosh ring */}
        <path
          d="M 24 81 C 12 87, 17 95, 44 91 C 74 86, 102 68, 103 54 C 103.5 48, 97 45, 91 46 C 96 47.5, 99 50.5, 98 55 C 95 67, 68 82, 40 87 C 21 90, 18 86, 25 82 Z"
          fill={`url(#${uid}-orbit)`}
          filter={`url(#${uid}-glow)`}
        />

        {/* Back lower-left leg of O transitioning under the center crossing */}
        <path
          d="M 60 64 C 65 73, 74 78, 83 75 C 93 72, 99 61, 97 49 C 95 37, 84 29, 72 31 C 61 33, 54 43, 51 54 C 48 64, 42 71, 32 72 L 32 62 C 39 61, 42 56, 45 48 C 49 35, 59 23, 74 22 C 91 21, 105 33, 106 50 C 107 67, 94 82, 78 83 C 66 84, 57 77, 52 67 Z"
          fill={`url(#${uid}-o-gold-deep)`}
        />

        {/* Right O upper specular gold rim */}
        <path
          d="M 52 50 C 56 36, 66 25, 80 25 C 93 25, 102 35, 102 48 C 102 62, 91 74, 77 74 C 68 74, 61 69, 57 62 C 62 66, 68 69, 75 69 C 87 69, 95 59, 95 48 C 95 37, 87 30, 77 30 C 66 30, 59 38, 55 50 Z"
          fill={`url(#${uid}-o-ribbon)`}
        />

        {/* Subtle shadow at crossing where P passes over O */}
        <path
          d="M 51 44 C 55 47, 59 54, 62 62 L 54 67 C 51 58, 48 52, 45 48 Z"
          fill="#120434"
          fillOpacity="0.45"
        />

        {/* Left P ribbon (vertical stem + sweeping upper arch + infinity crossover) */}
        <path
          d="M 22 86 L 22 57 C 22 41, 34 31, 48 33 C 58 34.5, 63 42, 65 52 C 67 61, 72 67, 79 67 C 85 67, 90 62, 91 55 C 92 66, 84 75, 73 75 C 63 75, 56 68, 54 57 C 52 48, 48 43, 42 43 C 35 43, 31 49, 31 58 L 31 82 C 31 85, 28 88, 22 86 Z"
          fill={`url(#${uid}-p-ribbon)`}
        />

        {/* Crisp highlight stroke along P inner curve for 3D bevel */}
        <path
          d="M 25 83 L 25 57 C 25 44, 34 36, 46 37 C 54 38, 58 44, 60 53"
          stroke={`url(#${uid}-p-hi)`}
          strokeWidth="2.4"
          strokeLinecap="round"
        />

        {/* 4-point golden sparkle star */}
        <path
          d="M 93 17 L 95.3 24.7 L 103 27 L 95.3 29.3 L 93 37 L 90.7 29.3 L 83 27 L 90.7 24.7 Z"
          fill={`url(#${uid}-star)`}
          filter={`url(#${uid}-glow)`}
        />
      </g>

      {/* Outer crisp metallic squircle border */}
      <rect
        x="3.5"
        y="3.5"
        width="113"
        height="113"
        rx="27.5"
        stroke={`url(#${uid}-border)`}
        strokeWidth="2.6"
      />
      {/* Subtle top-left glass specular edge */}
      <path
        d="M 10 31 C 10 15, 18 8, 34 8 L 76 8"
        stroke="#FFFFFF"
        strokeOpacity="0.28"
        strokeWidth="1.2"
        strokeLinecap="round"
      />
    </svg>
  );
}
