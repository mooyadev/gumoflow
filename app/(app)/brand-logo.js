// Marca horizontal oficial Gumô Flow em SVG inline adaptativo:
// usa currentColor para a tipografia (#09090F no claro / #FFFFFF no escuro)
// e var(--accent-brand, var(--accent)) para o detalhe do símbolo e acento circunflexo.
export function BrandLogo({ className = "brand-img", width = 146, height = 32, maskId = "gumoCut" }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 570 138"
      width={width}
      height={height}
      className={className}
      role="img"
      aria-label="Gumô Flow"
    >
      <defs>
        <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="570" height="138">
          <rect x="0" y="0" width="570" height="138" fill="white" />
          <rect x="333.37" y="52.05" width="6.69" height="16.72" fill="black" />
        </mask>
      </defs>
      <g transform="translate(24.00,24.00) scale(0.9000)">
        <path
          d="M 0 45.50 A 45.50 45.50 0 0 1 45.50 0 L 45.50 18.50 A 27.00 27.00 0 0 0 18.50 45.50 Z"
          fill="currentColor"
        />
        <path
          d="M 100 0 A 45.50 45.50 0 0 1 54.50 45.50 L 54.50 27.00 A 27.00 27.00 0 0 0 81.50 0 Z"
          fill="currentColor"
        />
        <path
          d="M 0 54.50 A 45.50 45.50 0 0 1 45.50 100 L 27.00 100 A 27.00 27.00 0 0 0 0 73.00 Z"
          fill="currentColor"
        />
        <path
          d="M 81.50 54.50 L 100 54.50 L 100 100 L 54.50 100 L 54.50 81.50 L 81.50 81.50 Z"
          fill="var(--accent-brand, var(--accent, #2563EB))"
        />
      </g>
      <path
        d="M425 -12Q345 -12 277.0 17.0Q209 46 158.0 98.0Q107 150 78.5 220.0Q50 290 50 373Q50 456 77.5 526.5Q105 597 155.5 648.5Q206 700 274.0 728.5Q342 757 422 757Q502 757 565.5 730.0Q629 703 673.0 658.5Q717 614 736 561L615 503Q594 561 544.0 597.0Q494 633 422 633Q352 633 298.5 600.0Q245 567 215.5 509.0Q186 451 186 373Q186 295 216.5 236.5Q247 178 301.0 145.0Q355 112 425 112Q482 112 530.0 134.5Q578 157 607.0 198.5Q636 240 636 297V354L698 300H422V415H772V340Q772 254 743.0 188.0Q714 122 664.5 77.5Q615 33 553.0 10.5Q491 -12 425 -12Z"
        fill="currentColor"
        transform="translate(138.20,98.31) scale(0.076000,-0.076000)"
      />
      <path
        d="M255 -12Q192 -12 145.5 16.0Q99 44 74.5 94.0Q50 144 50 211V544H181V222Q181 188 194.5 162.5Q208 137 233.5 122.5Q259 108 291 108Q323 108 348.0 122.5Q373 137 387.0 163.0Q401 189 401 225V544H532V0H408V107L419 88Q400 38 356.5 13.0Q313 -12 255 -12Z"
        fill="currentColor"
        transform="translate(198.61,98.31) scale(0.076000,-0.076000)"
      />
      <path
        d="M61 0V544H184V418L170 439Q185 498 230.0 527.0Q275 556 336 556Q403 556 454.0 521.0Q505 486 520 429L483 426Q508 491 558.0 523.5Q608 556 673 556Q731 556 776.5 530.0Q822 504 848.0 457.5Q874 411 874 350V0H743V319Q743 355 730.0 381.0Q717 407 694.0 421.5Q671 436 638 436Q607 436 583.0 421.5Q559 407 546.0 381.0Q533 355 533 319V0H402V319Q402 355 389.0 381.0Q376 407 352.5 421.5Q329 436 297 436Q266 436 242.0 421.5Q218 407 205.0 381.0Q192 355 192 319V0Z"
        fill="currentColor"
        transform="translate(242.68,98.31) scale(0.076000,-0.076000)"
      />
      <g mask={`url(#${maskId})`}>
        <path
          d="M327 -12Q247 -12 181.5 25.0Q116 62 77.5 126.0Q39 190 39 272Q39 354 77.5 418.0Q116 482 181.0 519.0Q246 556 327 556Q407 556 472.0 519.0Q537 482 575.5 418.5Q614 355 614 272Q614 190 575.0 126.0Q536 62 471.0 25.0Q406 -12 327 -12ZM327 108Q371 108 404.5 129.0Q438 150 457.5 187.5Q477 225 477 272Q477 320 457.5 356.5Q438 393 404.5 414.5Q371 436 327 436Q282 436 248.0 414.5Q214 393 194.5 356.5Q175 320 175 272Q175 225 194.5 187.5Q214 150 248.0 129.0Q282 108 327 108Z"
          fill="currentColor"
          transform="translate(311.90,98.31) scale(0.076000,-0.076000)"
        />
      </g>
      <polygon
        points="320.98,50.35 336.71,39.33 352.45,50.35 352.45,56.34 336.71,47.31 320.98,56.34"
        fill="var(--accent-brand, var(--accent, #2563EB))"
      />
      <path
        d="M88 0V745H548V670H168V411H518V336H168V0Z"
        fill="currentColor"
        transform="translate(375.76,98.31) scale(0.076000,-0.076000)"
      />
      <path
        d="M77 0V757H152V0Z"
        fill="currentColor"
        transform="translate(419.42,98.31) scale(0.076000,-0.076000)"
      />
      <path
        d="M328 -12Q252 -12 190.0 24.5Q128 61 91.5 124.5Q55 188 55 269Q55 349 91.0 412.0Q127 475 188.5 511.5Q250 548 328 548Q406 548 467.5 512.0Q529 476 564.5 413.0Q600 350 600 269Q600 187 563.0 123.5Q526 60 464.5 24.0Q403 -12 328 -12ZM328 63Q382 63 425.5 90.0Q469 117 494.5 164.0Q520 211 520 269Q520 327 494.5 373.0Q469 419 425.5 446.0Q382 473 328 473Q274 473 230.5 446.0Q187 419 161.0 373.0Q135 327 135 269Q135 211 161.0 164.0Q187 117 230.5 90.0Q274 63 328 63Z"
        fill="currentColor"
        transform="translate(436.32,98.31) scale(0.076000,-0.076000)"
      />
      <path
        d="M195 0 11 536H96L248 67H218L361 536H436L579 67H549L702 536H786L602 0H527L388 459H409L270 0Z"
        fill="currentColor"
        transform="translate(485.60,98.31) scale(0.076000,-0.076000)"
      />
    </svg>
  );
}
