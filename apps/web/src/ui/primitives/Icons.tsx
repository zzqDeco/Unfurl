interface IconProps {
  readonly size?: number;
}

export function SearchIcon({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="7" cy="7" r="4.5" />
      <path d="M10.5 10.5L14 14" />
    </svg>
  );
}

export function LayersIcon({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 2L14 5.2L8 8.4L2 5.2L8 2Z" />
      <path d="M2 8.2L8 11.4L14 8.2" />
      <path d="M2 11.2L8 14.4L14 11.2" />
    </svg>
  );
}

export function ChevronDownIcon({ size = 12 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4.5 6.5L8 10L11.5 6.5" />
    </svg>
  );
}

export function FlowLrIcon({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="1.75" y="5.25" width="4" height="5.5" rx="1" />
      <rect x="10.25" y="5.25" width="4" height="5.5" rx="1" />
      <path d="M5.75 8H10.25" />
      <path d="M8.75 6.5L10.25 8L8.75 9.5" />
    </svg>
  );
}

export function FlowTbIcon({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="5.25" y="1.75" width="5.5" height="4" rx="1" />
      <rect x="5.25" y="10.25" width="5.5" height="4" rx="1" />
      <path d="M8 5.75V10.25" />
      <path d="M6.5 8.75L8 10.25L9.5 8.75" />
    </svg>
  );
}

export function FitIcon({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.5 6V3.5C2.5 2.95 2.95 2.5 3.5 2.5H6" />
      <path d="M10 2.5H12.5C13.05 2.5 13.5 2.95 13.5 3.5V6" />
      <path d="M13.5 10V12.5C13.5 13.05 13.05 13.5 12.5 13.5H10" />
      <path d="M6 13.5H3.5C2.95 13.5 2.5 13.05 2.5 12.5V10" />
    </svg>
  );
}

export function CollapseIcon({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 2.5V6H2.5" />
      <path d="M13.5 6H10V2.5" />
      <path d="M10 13.5V10H13.5" />
      <path d="M2.5 10H6V13.5" />
    </svg>
  );
}

export function UndoIcon({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4.5 6.5L2 4L4.5 1.5" />
      <path d="M2.5 4H9.5C11.98 4 14 6.02 14 8.5C14 10.98 11.98 13 9.5 13H5" />
    </svg>
  );
}

export function RedoIcon({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M11.5 6.5L14 4L11.5 1.5" />
      <path d="M13.5 4H6.5C4.02 4 2 6.02 2 8.5C2 10.98 4.02 13 6.5 13H11" />
    </svg>
  );
}

export function SunIcon({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="8" cy="8" r="2.75" />
      <path d="M8 1.75V3M8 13V14.25M1.75 8H3M13 8H14.25M3.58 3.58L4.46 4.46M11.54 11.54L12.42 12.42M12.42 3.58L11.54 4.46M4.46 11.54L3.58 12.42" />
    </svg>
  );
}

export function MoonIcon({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M13.2 9.8A5.5 5.5 0 0 1 6.2 2.8A5.5 5.5 0 1 0 13.2 9.8Z" />
    </svg>
  );
}

export function CloseIcon({ size = 13 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
      <path d="M4 4L12 12M12 4L4 12" />
    </svg>
  );
}

export function HelpIcon({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="8" cy="8" r="6" />
      <path d="M6.2 6.2A1.9 1.9 0 0 1 9.8 6.8C9.8 8 8 8.2 8 9.4" />
      <circle cx="8" cy="11.6" r="0.55" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function DownloadIcon({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 2.25V10.25" />
      <path d="M5 7.5L8 10.5L11 7.5" />
      <path d="M2.5 11.75V12.75C2.5 13.3 2.95 13.75 3.5 13.75H12.5C13.05 13.75 13.5 13.3 13.5 12.75V11.75" />
    </svg>
  );
}

export function RouteIcon({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="3.5" cy="12" r="1.75" />
      <circle cx="12.5" cy="4" r="1.75" />
      <path d="M5.25 12H8.5C9.6 12 10.25 11.35 10.25 10.25V5.75C10.25 4.65 10.9 4 12 4H10.75" />
    </svg>
  );
}

export function RadarIcon({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="8" cy="8" r="6" />
      <circle cx="8" cy="8" r="2.75" />
      <path d="M8 8L12.2 3.8" />
    </svg>
  );
}

export function DiffIcon({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 3.25V7.75M5.75 5.5H10.25" />
      <path d="M5.75 11.75H10.25" />
    </svg>
  );
}

export function CodeJumpIcon({ size = 13 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5.5 4.5L2 8L5.5 11.5" />
      <path d="M10.5 4.5L14 8L10.5 11.5" />
      <path d="M8.8 3.5L7.2 12.5" />
    </svg>
  );
}

export function MinimapIcon({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2" y="2.75" width="12" height="10.5" rx="1.8" />
      <rect x="4.25" y="5" width="4.5" height="3.5" rx="0.8" />
      <path d="M10.5 9.75H12" />
    </svg>
  );
}
