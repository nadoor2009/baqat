import React from 'react';
import Svg, { Path, G, Defs, Mask, Rect, Circle } from 'react-native-svg';

export const colors = {
  primary: '#5B2EFF',
  deep: '#211345',
  background: '#FFFBF4',
  surface: '#FFFFFF',
  ink: '#211345',
  muted: '#5B4969',
  soft: '#EEE8FF',
  border: '#E5DDF3',
  outline: '#877393',
  onPrimary: '#FFFFFF',
  onDeep: '#F1E7FA',
};

const paths = {
  home: 'M3 10l9-7 9 7v10H3z M9 20v-6h6v6',
  search: 'M16 16l5 5 M18 11a7 7 0 1 1-14 0 7 7 0 0 1 14 0z',
  heart: 'M20.8 9.1c0 4.2-8.8 9.6-8.8 9.6s-8.8-5.4-8.8-9.6a4.5 4.5 0 0 1 8.8-1.3 4.5 4.5 0 0 1 8.8 1.3z',
  account: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2 M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0z',
  pin: 'M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0z M15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  food: 'M4 3v5a3 3 0 0 0 6 0V3 M7 3v18 M20 3v18 M20 3c-4 0-5 5-5 10h5',
  fun: 'M7 7h10c2 0 3 2 4 5l1 3a2 2 0 0 1-3 2l-3-2H8l-3 2a2 2 0 0 1-3-2l1-3c1-3 2-5 4-5z M6 11h4m-2-2v4m7-2h.1m3 0h.1',
  travel: 'M22 2 9 15 M22 2l-8 20-5-7-7-5 20-8z',
  stay: 'M3 18V6m18 12v-6H3m0 4h18 M7 12V9h4v3m2 0V8h5a3 3 0 0 1 3 3',
  sports: 'M3 8v8m4-10v12m10-12v12m4-10v8M7 12h10',
  wellness: 'M12 20c-5 0-8-3-8-8 4 0 7 2 8 5 1-3 4-5 8-5 0 5-3 8-8 8z M12 16c-3-3-3-6 0-10 3 4 3 7 0 10z',
  shopping: 'M4 8h16l1 13H3z M8 9V6a4 4 0 0 1 8 0v3',
  events: 'M4 5h16v16H4z M4 10h16 M8 3v4m8-4v4 M8 15h2m4 0h2',
  learning: 'M3 5h5a4 4 0 0 1 4 4v12a4 4 0 0 0-4-4H3z M21 5h-5a4 4 0 0 0-4 4v12a4 4 0 0 1 4-4h5z',
  services: 'M4 8h16v12H4z M8 8V5h8v3 M4 13h16 M10 13v2h4v-2',
  other: 'M12 3v18m-9-9h18 M6 6l12 12m0-12L6 18',
  check: 'm5 12 5 5 9-10',
};

export function Icon({ name, color = colors.primary, size = 24, filled = false }) {
  return <Svg width={size} height={size} viewBox="0 0 24 24" accessible={false}
    accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
    <Path d={paths[name]} fill={filled ? color : 'none'} stroke={color} strokeWidth={1.75}
      strokeLinecap="round" strokeLinejoin="round" />
  </Svg>;
}

export function BrandMark({ size = 36, reversed = false }) {
  return <Svg width={size} height={size} viewBox="0 0 120 120" accessible={false}>
    <Defs>
      <Mask id="ticketNotches" maskType="luminance">
        <Rect width="120" height="120" fill="#FFFFFF" />
        <Circle cx="29" cy="36" r="5.5" fill="#000000" />
        <Circle cx="29" cy="84" r="5.5" fill="#000000" />
      </Mask>
    </Defs>
    <G transform="translate(3 0)">
      <G mask="url(#ticketNotches)">
        <Path d="M26,14 H60 A22,22 0 0 1 60,58 H26 Z" fill={reversed ? '#FFC83D' : '#FF5C9D'} />
        <Path d="M26,62 H66 A22,22 0 0 1 66,106 H26 Z" fill={reversed ? '#FFFFFF' : '#5B2EFF'} />
      </G>
      <Path d="M40,22 V98" stroke={reversed ? '#5B2EFF' : '#FFFFFF'}
        strokeWidth="3" strokeDasharray="4 6" strokeLinecap="round" fill="none" />
    </G>
  </Svg>;
}
