export function PingMailLogo({ className = "h-9 w-9" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="PingMail Logo"
    >
      <rect
        x="2"
        y="2"
        width="60"
        height="60"
        rx="16"
        fill="#06122E"
        stroke="#16356B"
        strokeWidth="2"
      />
      {/* P stem & top loop */}
      <path
        d="M21 47V30C21 26.5 23.8 24 27.5 24H37C41.5 24 44.5 21 44.5 17.5C44.5 14 41.5 11.5 37 11.5H21"
        stroke="#67F5FF"
        strokeWidth="6.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Envelope V flap & bottom bar */}
      <path
        d="M29.5 30.5L39 38.5L48.5 30.5V44.5C48.5 46.2 47.2 47.5 45.5 47.5H29.5"
        stroke="#67F5FF"
        strokeWidth="4.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
