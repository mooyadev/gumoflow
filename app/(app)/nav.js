"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const iconProps = {
  width: 18,
  height: 18,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.7,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": "true",
};

const links = [
  {
    href: "/pedidos",
    label: "Pedidos",
    icon: (
      <svg {...iconProps}>
        <path d="M6 3.5h7l5 5V20.5H6z" />
        <path d="M13 3.5v5h5" />
        <path d="M9 13h6M9 16.5h4" />
      </svg>
    ),
  },
  {
    href: "/catalogo",
    label: "Catálogo",
    tour: "catalogo",
    icon: (
      <svg {...iconProps}>
        <path d="M3.5 8.5 12 4.2l8.5 4.3v7L12 19.8 3.5 15.5z" />
        <path d="M3.5 8.5 12 12.8l8.5-4.3M12 12.8v7" />
      </svg>
    ),
  },
  {
    href: "/clientes",
    label: "Clientes",
    tour: "clientes",
    icon: (
      <svg {...iconProps}>
        <circle cx="9" cy="8" r="3.2" />
        <path d="M3.3 19.2a5.7 5.7 0 0 1 11.4 0" />
        <path d="M16.2 5.6a3.2 3.2 0 0 1 0 5.6" />
        <path d="M17.6 19.2a5.7 5.7 0 0 0-1.7-4" />
      </svg>
    ),
  },
];

const reportLink = {
  href: "/relatorios",
  label: "Relatórios",
  icon: (
    <svg {...iconProps}>
      <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
    </svg>
  ),
};

const ownerLink = {
  href: "/usuarios",
  label: "Usuários",
  icon: (
    <svg {...iconProps}>
      <circle cx="9" cy="8" r="3" />
      <circle cx="17" cy="9.5" r="2.3" />
      <path d="M3.2 19a5.8 5.8 0 0 1 11.6 0" />
      <path d="M15.6 19a4.5 4.5 0 0 1 5.2-4.4" />
    </svg>
  ),
};

function isActive(pathname, href) {
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function NavLinks({ className, isOwner = false, modules = {} }) {
  const pathname = usePathname();
  const items = [
    ...links,
    ...(modules.relatorios ? [reportLink] : []),
    ...(isOwner ? [ownerLink] : []),
  ];
  return (
    <nav className={className}>
      {items.map((link) => (
        <Link
          key={link.href}
          href={link.href}
          className={isActive(pathname, link.href) ? "active" : ""}
          data-tour={link.tour}
        >
          {link.icon}
          <span>{link.label}</span>
        </Link>
      ))}
    </nav>
  );
}
