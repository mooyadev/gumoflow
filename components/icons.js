// Ícones de interface do Gumô Flow: traço fino em currentColor, sem emojis Unicode
// (regra permanente no AGENTS.md). São decorativos: o texto ou o aria-label fica no
// elemento que os contém.

function Icon({ size = 14, children }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={{ flexShrink: 0, verticalAlign: "-0.125em" }}
    >
      {children}
    </svg>
  );
}

export function CheckIcon({ size }) {
  return (
    <Icon size={size}>
      <path d="M20 6 9 17l-5-5" />
    </Icon>
  );
}

export function CloseIcon({ size }) {
  return (
    <Icon size={size}>
      <path d="M18 6 6 18M6 6l12 12" />
    </Icon>
  );
}

export function SparklesIcon({ size }) {
  return (
    <Icon size={size}>
      <path d="M11 4.5 12.9 10l5.6 2-5.6 2L11 19.5 9.1 14l-5.6-2 5.6-2z" />
      <path d="M19 3v4M17 5h4" />
    </Icon>
  );
}

export function InstallIcon({ size }) {
  return (
    <Icon size={size}>
      <path d="M12 3v12M7 10l5 5 5-5M5 21h14" />
    </Icon>
  );
}

// Símbolo "Compartilhar" do iOS (seta para cima saindo da caixa).
export function ShareIcon({ size }) {
  return (
    <Icon size={size}>
      <path d="M12 15V3M8 6.5 12 3l4 3.5M8 10H5v11h14V10h-3" />
    </Icon>
  );
}
