"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import "./login.css";

const STORAGE_KEY = "gumo_flow_last_auth_method";

const ERROR_MESSAGES = {
  "1": "E-mail ou senha incorretos. Confira seus dados e tente novamente.",
  google: "Não foi possível concluir o login com o Google. Tente novamente.",
  google_sem_conta:
    "Esta conta Google ainda não tem acesso cadastrado. Peça um convite ao administrador ou entre com e-mail e senha.",
  google_config:
    "O login com Google ainda está sendo configurado neste ambiente. Use e-mail e senha por enquanto.",
};

const LEGAL_COPY = {
  privacidade: {
    title: "Política de privacidade",
    body: "Seus dados de acesso e registros comerciais no Gumô Flow são utilizados exclusivamente para autenticação e operação da sua conta na plataforma da Gumô Vibe Tech.",
  },
  termos: {
    title: "Termos de uso",
    body: "O acesso ao Gumô Flow é restrito a usuários autorizados. Em caso de dúvidas ou suporte, entre em contato pelo e-mail gumovibetech@gmail.com.",
  },
};

export function LoginClient({ loginAction, errorCode, okCode }) {
  const shouldOpenEmailInitially = errorCode === "1" || okCode === "senha";

  const [emailOpen, setEmailOpen] = useState(shouldOpenEmailInitially);
  const [showPassword, setShowPassword] = useState(false);
  const [lastMethod, setLastMethod] = useState(null);
  const [emailVal, setEmailVal] = useState("");
  const [passVal, setPassVal] = useState("");
  const [emailErr, setEmailErr] = useState("");
  const [passErr, setPassErr] = useState("");
  const [submitting, setSubmitting] = useState(null); // "google" | "email" | null
  const [legalKey, setLegalKey] = useState(null);

  const emailInputRef = useRef(null);
  const passInputRef = useRef(null);
  const canvasRef = useRef(null);
  const stageRef = useRef(null);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved === "google" || saved === "email") setLastMethod(saved);
    } catch {}
  }, []);

  useEffect(() => {
    if (emailOpen && emailInputRef.current) {
      const t = window.setTimeout(() => emailInputRef.current?.focus(), 140);
      return () => window.clearTimeout(t);
    }
  }, [emailOpen]);

  useEffect(() => {
    if (!legalKey) return;
    const onKey = (e) => {
      if (e.key === "Escape") setLegalKey(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [legalKey]);

  // 60fps Kinetic Dot-Matrix Flow Background (sem linha de onda móvel)
  useEffect(() => {
    const flowCanvas = canvasRef.current;
    const logoStage = stageRef.current;
    if (!flowCanvas || !flowCanvas.getContext) return;

    const ctx = flowCanvas.getContext("2d");
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let rafId = null;
    let width = 0;
    let height = 0;
    let dpr = 1;
    let pointerX = 0.52;
    let pointerY = 0.44;
    let targetX = 0.52;
    let targetY = 0.44;
    let hasPointer = false;

    function resizeCanvas() {
      const rect = flowCanvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = Math.round(rect.width);
      height = Math.round(rect.height);
      flowCanvas.width = Math.round(width * dpr);
      flowCanvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function renderFlowFrame(timeMs) {
      if (!width || !height) return;
      const t = timeMs * 0.00055;
      pointerX += (targetX - pointerX) * 0.05;
      pointerY += (targetY - pointerY) * 0.05;

      ctx.fillStyle = "#09090F";
      ctx.fillRect(0, 0, width, height);

      const glowX = width * (0.5 + Math.sin(t * 0.7) * 0.12 + (pointerX - 0.5) * 0.22);
      const glowY = height * (0.46 + Math.cos(t * 0.55) * 0.1 + (pointerY - 0.5) * 0.22);
      const baseGlow = ctx.createRadialGradient(glowX, glowY, 0, glowX, glowY, Math.max(width, height) * 0.68);
      baseGlow.addColorStop(0, "rgba(37, 99, 235, 0.34)");
      baseGlow.addColorStop(0.42, "rgba(29, 78, 216, 0.12)");
      baseGlow.addColorStop(1, "rgba(9, 9, 15, 0)");
      ctx.fillStyle = baseGlow;
      ctx.fillRect(0, 0, width, height);

      const glow2X = width * (0.28 + Math.cos(t * 0.5) * 0.18);
      const glow2Y = height * (0.72 + Math.sin(t * 0.65) * 0.14);
      const iceGlow = ctx.createRadialGradient(glow2X, glow2Y, 0, glow2X, glow2Y, Math.max(width, height) * 0.45);
      iceGlow.addColorStop(0, "rgba(96, 165, 250, 0.16)");
      iceGlow.addColorStop(0.55, "rgba(37, 99, 235, 0.04)");
      iceGlow.addColorStop(1, "rgba(9, 9, 15, 0)");
      ctx.fillStyle = iceGlow;
      ctx.fillRect(0, 0, width, height);

      const gap = width < 480 ? 18 : 21;
      const cols = Math.ceil(width / gap) + 2;
      const rows = Math.ceil(height / gap) + 2;
      const offsetX = (width - (cols - 1) * gap) * 0.5;
      const offsetY = (height - (rows - 1) * gap) * 0.5;
      const mx = pointerX * width;
      const my = pointerY * height;

      for (let r = 0; r < rows; r++) {
        const baseY = offsetY + r * gap;
        const ny = baseY / height;
        for (let c = 0; c < cols; c++) {
          const baseX = offsetX + c * gap;
          const nx = baseX / width;
          const wave1 = Math.sin(nx * 4.8 - ny * 2.6 - t * 2.1);
          const wave2 = Math.cos(nx * 2.4 + ny * 4.2 - t * 1.45);
          const ridge = wave1 * 0.62 + wave2 * 0.38;
          const diagDist = Math.abs(nx * 0.85 + (1 - ny) * 0.85 - 0.85 + Math.sin(t * 0.6 + nx * 2.2) * 0.14);
          const band = Math.max(0, 1 - diagDist * 2.1);

          let cursorBoost = 0;
          if (hasPointer) {
            const dx = baseX - mx;
            const dy = baseY - my;
            cursorBoost = Math.max(0, 1 - Math.sqrt(dx * dx + dy * dy) / 180);
          }

          const energy = Math.min(1, Math.max(0, (ridge * 0.5 + 0.5) * 0.55 + band * 0.58 + cursorBoost * 0.42 - 0.18));
          const px = baseX + wave2 * 3.5;
          const py = baseY + ridge * 7.5 - cursorBoost * 6;
          const radius = 0.85 + energy * 2.35;

          if (energy > 0.78) {
            ctx.fillStyle = `rgba(219, 234, 254, ${Math.min(0.96, 0.65 + (energy - 0.78) * 1.5).toFixed(3)})`;
          } else if (energy > 0.42) {
            ctx.fillStyle = `rgba(59, 130, 246, ${Math.min(0.88, 0.22 + (energy - 0.42) * 1.35).toFixed(3)})`;
          } else {
            ctx.fillStyle = `rgba(148, 163, 184, ${(0.08 + energy * 0.32).toFixed(3)})`;
          }

          ctx.beginPath();
          ctx.arc(px, py, radius, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    function startLoop() {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      resizeCanvas();
      if (reducedMotion.matches) {
        renderFlowFrame(2400);
        return;
      }
      const tick = (now) => {
        renderFlowFrame(now);
        rafId = window.requestAnimationFrame(tick);
      };
      rafId = window.requestAnimationFrame(tick);
    }

    const onMove = (e) => {
      if (!logoStage) return;
      const rect = logoStage.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      targetX = (e.clientX - rect.left) / rect.width;
      targetY = (e.clientY - rect.top) / rect.height;
      hasPointer = true;
    };
    const onLeave = () => {
      targetX = 0.52;
      targetY = 0.44;
      hasPointer = false;
    };
    const onResize = () => {
      resizeCanvas();
      if (reducedMotion.matches) renderFlowFrame(2400);
    };

    logoStage?.addEventListener("pointermove", onMove);
    logoStage?.addEventListener("pointerleave", onLeave);
    window.addEventListener("resize", onResize);

    let ro = null;
    if (typeof window.ResizeObserver === "function" && logoStage) {
      ro = new window.ResizeObserver(onResize);
      ro.observe(logoStage);
    }
    reducedMotion.addEventListener?.("change", startLoop);
    startLoop();

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      logoStage?.removeEventListener("pointermove", onMove);
      logoStage?.removeEventListener("pointerleave", onLeave);
      window.removeEventListener("resize", onResize);
      ro?.disconnect();
      reducedMotion.removeEventListener?.("change", startLoop);
    };
  }, []);

  function handleReplayStage() {
    const el = stageRef.current;
    if (!el) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    el.classList.add("is-replaying");
    void el.offsetWidth;
    el.classList.remove("is-replaying");
  }

  function handleGoogleLogin() {
    try {
      window.localStorage.setItem(STORAGE_KEY, "google");
    } catch {}
    setSubmitting("google");
    window.location.href = "/api/auth/google";
  }

  function handleEmailSubmit(e) {
    const email = emailVal.trim();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    let invalid = false;

    if (!email) {
      setEmailErr("Digite seu e-mail para continuar.");
      invalid = true;
    } else if (!emailRegex.test(email)) {
      setEmailErr("Digite um e-mail válido (ex.: nome@empresa.com.br).");
      invalid = true;
    } else {
      setEmailErr("");
    }

    if (!passVal) {
      setPassErr("Digite sua senha.");
      if (!invalid) passInputRef.current?.focus();
      invalid = true;
    } else {
      setPassErr("");
    }

    if (invalid) {
      e.preventDefault();
      if (!email || !emailRegex.test(email)) emailInputRef.current?.focus();
      return;
    }

    try {
      window.localStorage.setItem(STORAGE_KEY, "email");
    } catch {}
    setSubmitting("email");
  }

  const serverError = errorCode ? ERROR_MESSAGES[errorCode] || ERROR_MESSAGES["1"] : null;
  const serverOk = okCode === "senha" ? "Senha alterada com sucesso. Entre com a nova senha." : null;
  const legalData = legalKey ? LEGAL_COPY[legalKey] : null;

  return (
    <div className="gf-login-root">
      <div className="page-shell">
        <main className="auth-card" aria-labelledby="loginTitle">
          {/* Coluna Esquerda (Desktop) / Inferior (Mobile) */}
          <section className="form-panel">
            <div className="desktop-brand-bar" aria-label="Gumô Flow">
              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 570 138" role="img" aria-label="Gumô Flow">
          <defs>
            <mask id="oCutLightTop" maskUnits="userSpaceOnUse" x="0" y="0" width="570" height="138">
              <rect x="0" y="0" width="570" height="138" fill="white" />
              <rect x="333.37" y="52.05" width="6.69" height="16.72" fill="black" />
            </mask>
          </defs>
          <g transform="translate(24.00,24.00) scale(0.9000)">
            <path d="M 0 45.50 A 45.50 45.50 0 0 1 45.50 0 L 45.50 18.50 A 27.00 27.00 0 0 0 18.50 45.50 Z" fill="#09090F" />
            <path d="M 100 0 A 45.50 45.50 0 0 1 54.50 45.50 L 54.50 27.00 A 27.00 27.00 0 0 0 81.50 0 Z" fill="#09090F" />
            <path d="M 0 54.50 A 45.50 45.50 0 0 1 45.50 100 L 27.00 100 A 27.00 27.00 0 0 0 0 73.00 Z" fill="#09090F" />
            <path d="M 81.50 54.50 L 100 54.50 L 100 100 L 54.50 100 L 54.50 81.50 L 81.50 81.50 Z" fill="#2563EB" />
          </g>
          <path d="M425 -12Q345 -12 277.0 17.0Q209 46 158.0 98.0Q107 150 78.5 220.0Q50 290 50 373Q50 456 77.5 526.5Q105 597 155.5 648.5Q206 700 274.0 728.5Q342 757 422 757Q502 757 565.5 730.0Q629 703 673.0 658.5Q717 614 736 561L615 503Q594 561 544.0 597.0Q494 633 422 633Q352 633 298.5 600.0Q245 567 215.5 509.0Q186 451 186 373Q186 295 216.5 236.5Q247 178 301.0 145.0Q355 112 425 112Q482 112 530.0 134.5Q578 157 607.0 198.5Q636 240 636 297V354L698 300H422V415H772V340Q772 254 743.0 188.0Q714 122 664.5 77.5Q615 33 553.0 10.5Q491 -12 425 -12Z" fill="#09090F" transform="translate(138.20,98.31) scale(0.076000,-0.076000)" />
          <path d="M255 -12Q192 -12 145.5 16.0Q99 44 74.5 94.0Q50 144 50 211V544H181V222Q181 188 194.5 162.5Q208 137 233.5 122.5Q259 108 291 108Q323 108 348.0 122.5Q373 137 387.0 163.0Q401 189 401 225V544H532V0H408V107L419 88Q400 38 356.5 13.0Q313 -12 255 -12Z" fill="#09090F" transform="translate(198.61,98.31) scale(0.076000,-0.076000)" />
          <path d="M61 0V544H184V418L170 439Q185 498 230.0 527.0Q275 556 336 556Q403 556 454.0 521.0Q505 486 520 429L483 426Q508 491 558.0 523.5Q608 556 673 556Q731 556 776.5 530.0Q822 504 848.0 457.5Q874 411 874 350V0H743V319Q743 355 730.0 381.0Q717 407 694.0 421.5Q671 436 638 436Q607 436 583.0 421.5Q559 407 546.0 381.0Q533 355 533 319V0H402V319Q402 355 389.0 381.0Q376 407 352.5 421.5Q329 436 297 436Q266 436 242.0 421.5Q218 407 205.0 381.0Q192 355 192 319V0Z" fill="#09090F" transform="translate(242.68,98.31) scale(0.076000,-0.076000)" />
          <g mask="url(#oCutLightTop)">
            <path d="M327 -12Q247 -12 181.5 25.0Q116 62 77.5 126.0Q39 190 39 272Q39 354 77.5 418.0Q116 482 181.0 519.0Q246 556 327 556Q407 556 472.0 519.0Q537 482 575.5 418.5Q614 355 614 272Q614 190 575.0 126.0Q536 62 471.0 25.0Q406 -12 327 -12ZM327 108Q371 108 404.5 129.0Q438 150 457.5 187.5Q477 225 477 272Q477 320 457.5 356.5Q438 393 404.5 414.5Q371 436 327 436Q282 436 248.0 414.5Q214 393 194.5 356.5Q175 320 175 272Q175 225 194.5 187.5Q214 150 248.0 129.0Q282 108 327 108Z" fill="#09090F" transform="translate(311.90,98.31) scale(0.076000,-0.076000)" />
          </g>
          <polygon points="320.98,50.35 336.71,39.33 352.45,50.35 352.45,56.34 336.71,47.31 320.98,56.34" fill="#2563EB" />
          <path d="M88 0V745H548V670H168V411H518V336H168V0Z" fill="#09090F" transform="translate(375.76,98.31) scale(0.076000,-0.076000)" />
          <path d="M77 0V757H152V0Z" fill="#09090F" transform="translate(419.42,98.31) scale(0.076000,-0.076000)" />
          <path d="M328 -12Q252 -12 190.0 24.5Q128 61 91.5 124.5Q55 188 55 269Q55 349 91.0 412.0Q127 475 188.5 511.5Q250 548 328 548Q406 548 467.5 512.0Q529 476 564.5 413.0Q600 350 600 269Q600 187 563.0 123.5Q526 60 464.5 24.0Q403 -12 328 -12ZM328 63Q382 63 425.5 90.0Q469 117 494.5 164.0Q520 211 520 269Q520 327 494.5 373.0Q469 419 425.5 446.0Q382 473 328 473Q274 473 230.5 446.0Q187 419 161.0 373.0Q135 327 135 269Q135 211 161.0 164.0Q187 117 230.5 90.0Q274 63 328 63Z" fill="#09090F" transform="translate(436.32,98.31) scale(0.076000,-0.076000)" />
          <path d="M195 0 11 536H96L248 67H218L361 536H436L579 67H549L702 536H786L602 0H527L388 459H409L270 0Z" fill="#09090F" transform="translate(485.60,98.31) scale(0.076000,-0.076000)" />
        </svg>
            </div>

            <div className="form-inner">
              <div className="login-view">
                <span className="kicker-tag">
                  <span className="kicker-dot" aria-hidden="true" />
                  Acesso rápido
                </span>

                <h1 id="loginTitle" className="auth-heading">
                  Bem-vindo de volta!
                </h1>

                {serverError && (
                  <p className="gf-banner gf-banner--error" role="alert">
                    {serverError}
                  </p>
                )}
                {serverOk && (
                  <p className="gf-banner gf-banner--ok" role="status">
                    {serverOk}
                  </p>
                )}

                <div className="auth-stack">
                  <button
                    type="button"
                    className={`auth-btn${lastMethod === "google" ? " is-last-used" : ""}`}
                    onClick={handleGoogleLogin}
                    disabled={submitting !== null}
                    aria-busy={submitting === "google"}
                  >
                    {submitting === "google" ? (
                      <>
                        <span className="spinner" aria-hidden="true" />
                        Conectando ao Google...
                      </>
                    ) : (
                      <>
                        <span className="btn-icon" aria-hidden="true">
                          <svg viewBox="0 0 24 24" width="20" height="20">
                            <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.44a5.5 5.5 0 0 1-2.39 3.61v3h3.87c2.26-2.08 3.57-5.15 3.57-8.64Z" />
                            <path fill="#34A853" d="M12 24c3.24 0 5.95-1.07 7.93-2.9l-3.87-3c-1.07.72-2.44 1.15-4.06 1.15-3.12 0-5.77-2.11-6.71-4.95H1.29v3.1A12 12 0 0 0 12 24Z" />
                            <path fill="#FBBC05" d="M5.29 14.3a7.2 7.2 0 0 1 0-4.6V6.6H1.29a12 12 0 0 0 0 10.8l4-3.1Z" />
                            <path fill="#EA4335" d="M12 4.75c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.29 6.6l4 3.1C6.23 6.86 8.88 4.75 12 4.75Z" />
                          </svg>
                        </span>
                        <span className="btn-label">Continuar com o Google</span>
                        {lastMethod === "google" && (
                          <span className="last-used-pill">Último usado</span>
                        )}
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    className={`auth-btn${lastMethod === "email" ? " is-last-used" : ""}`}
                    aria-expanded={emailOpen}
                    aria-controls="emailDrawer"
                    onClick={() => setEmailOpen((v) => !v)}
                    disabled={submitting !== null}
                  >
                    <span className="btn-icon" aria-hidden="true">
                      <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                        <rect x="3" y="5" width="18" height="14" rx="2.5" />
                        <path d="m4 7 8 6 8-6" />
                      </svg>
                    </span>
                    <span className="btn-label">Continuar com e-mail</span>
                    {lastMethod === "email" && (
                      <span className="last-used-pill">Último usado</span>
                    )}
                    <svg className="btn-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="m6 9 6 6 6-6" />
                    </svg>
                  </button>
                </div>

                {/* Formulário de e-mail conectado à Server Action real */}
                <div id="emailDrawer" className={`email-drawer${emailOpen ? " is-open" : ""}`} aria-hidden={!emailOpen}>
                  <div className="email-drawer-inner">
                    <form action={loginAction} onSubmit={handleEmailSubmit} className="email-form" noValidate>
                      <div className="field-group">
                        <label htmlFor="emailInput" className="field-label">E-mail</label>
                        <input
                          ref={emailInputRef}
                          id="emailInput"
                          name="email"
                          type="email"
                          className="field-input"
                          placeholder="voce@empresa.com.br"
                          autoComplete="email"
                          inputMode="email"
                          value={emailVal}
                          onChange={(e) => {
                            setEmailVal(e.target.value);
                            if (emailErr) setEmailErr("");
                          }}
                          aria-invalid={Boolean(emailErr)}
                          required
                        />
                        <p className={`field-error${emailErr ? " is-visible" : ""}`} role="alert">
                          {emailErr}
                        </p>
                      </div>

                      <div className="field-group">
                        <label htmlFor="passwordInput" className="field-label">Senha</label>
                        <div className="password-wrap">
                          <input
                            ref={passInputRef}
                            id="passwordInput"
                            name="password"
                            type={showPassword ? "text" : "password"}
                            className="field-input"
                            placeholder="Sua senha"
                            autoComplete="current-password"
                            value={passVal}
                            onChange={(e) => {
                              setPassVal(e.target.value);
                              if (passErr) setPassErr("");
                            }}
                            aria-invalid={Boolean(passErr)}
                            required
                          />
                          <button
                            type="button"
                            className="toggle-password"
                            aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"}
                            aria-pressed={showPassword}
                            onClick={() => setShowPassword((v) => !v)}
                          >
                            {!showPassword ? (
                              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" aria-hidden="true">
                                <path d="M8.8 6.4 12 4.2l3.2 2.2" stroke="var(--flow-blue)" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
                                <path d="M2.5 13c1.9-3.6 5.4-5.5 9.5-5.5s7.6 1.9 9.5 5.5c-1.9 3.6-5.4 5.5-9.5 5.5S4.4 16.6 2.5 13Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
                                <circle cx="12" cy="13" r="2.7" fill="var(--flow-blue)" />
                              </svg>
                            ) : (
                              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" aria-hidden="true">
                                <path d="M8.8 6.4 12 4.2l3.2 2.2" stroke="var(--flow-blue)" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" opacity="0.55" />
                                <path d="M2.5 13c1.9-3.6 5.4-5.5 9.5-5.5s7.6 1.9 9.5 5.5c-1.9 3.6-5.4 5.5-9.5 5.5S4.4 16.6 2.5 13Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
                                <path d="M4.5 19.5 19.5 4.5" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
                              </svg>
                            )}
                          </button>
                        </div>
                        <p className={`field-error${passErr ? " is-visible" : ""}`} role="alert">
                          {passErr}
                        </p>
                      </div>

                      <div className="form-options-row">
                        <span className="checkbox-label" style={{ color: "var(--ink-secondary)", fontSize: "0.8125rem" }}>
                          Sessão segura por 30 dias
                        </span>
                        <Link href="/recuperar" className="text-link">
                          Esqueci minha senha
                        </Link>
                      </div>

                      <button
                        type="submit"
                        className="primary-submit"
                        disabled={submitting !== null}
                        aria-busy={submitting === "email"}
                      >
                        {submitting === "email" ? (
                          <>
                            <span className="spinner" aria-hidden="true" />
                            Entrando...
                          </>
                        ) : (
                          "Entrar no Gumô Flow"
                        )}
                      </button>
                    </form>
                  </div>
                </div>
              </div>

              <footer className="legal-footer" aria-label="Links legais">
                <button type="button" className="legal-link" onClick={() => setLegalKey("privacidade")}>
                  Política de privacidade
                </button>
                <span className="legal-dot" aria-hidden="true" />
                <button type="button" className="legal-link" onClick={() => setLegalKey("termos")}>
                  Termos de uso
                </button>
              </footer>
            </div>

            <div className="desktop-copyright">
              © 2026 Gumô Flow · Gumô Vibe Tech
            </div>
          </section>

          {/* Coluna Direita (Desktop) / Topo (Mobile): Palco Cinético + 04A + Slogan */}
          <aside className="art-panel" aria-label="Identidade visual Gumô Flow">
            <div
              ref={stageRef}
              className="logo-stage"
              role="button"
              tabIndex={0}
              onClick={handleReplayStage}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  handleReplayStage();
                }
              }}
              title="Toque para rever a animação da marca"
            >
              <canvas ref={canvasRef} className="flow-canvas" aria-hidden="true" />
              <div className="ambient-glow" aria-hidden="true" />
              <div className="kinetic-vignette" aria-hidden="true" />

              <div className="stage-center">
                <svg className="gumo-kinetic-logo" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 570 138" role="img" aria-label="Gumô Flow">
            <defs>
              <mask id="oCutStory" maskUnits="userSpaceOnUse" x="0" y="0" width="570" height="138">
                <rect x="0" y="0" width="570" height="138" fill="white" />
                <rect className="story-notch-cutter" x="333.37" y="52.05" width="6.69" height="16.72" fill="black" />
              </mask>

              <clipPath id="wordmarkRevealClip">
                <rect className="story-wordmark-clip" x="132" y="0" width="440" height="138" style={{ transformOrigin: "132px 69px" }} />
              </clipPath>

              <linearGradient id="storyShimmer" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0" />
                <stop offset="50%" stop-color="#FFFFFF" stop-opacity="0.72" />
                <stop offset="100%" stop-color="#FFFFFF" stop-opacity="0" />
              </linearGradient>

              <clipPath id="clipStoryL">
                <path d="M 81.50 54.50 L 100 54.50 L 100 100 L 54.50 100 L 54.50 81.50 L 81.50 81.50 Z" />
              </clipPath>
            </defs>

            <g className="story-symbol-mover">
              <g transform="translate(24.00,24.00) scale(0.9000)">
                <circle className="story-blueprint" cx="50" cy="50" r="46" fill="none" stroke="#60A5FA" strokeWidth="1" stroke-dasharray="290" />
                <circle className="story-snap-ring" cx="50" cy="50" r="46" fill="none" stroke="#3B82F6" />

                <path className="story-piece-1" d="M 0 45.50 A 45.50 45.50 0 0 1 45.50 0 L 45.50 18.50 A 27.00 27.00 0 0 0 18.50 45.50 Z" fill="#FFFFFF" />
                <path className="story-piece-2" d="M 100 0 A 45.50 45.50 0 0 1 54.50 45.50 L 54.50 27.00 A 27.00 27.00 0 0 0 81.50 0 Z" fill="#FFFFFF" />
                <path className="story-piece-3" d="M 0 54.50 A 45.50 45.50 0 0 1 45.50 100 L 27.00 100 A 27.00 27.00 0 0 0 0 73.00 Z" fill="#FFFFFF" />

                <g className="story-piece-4">
                  <path d="M 81.50 54.50 L 100 54.50 L 100 100 L 54.50 100 L 54.50 81.50 L 81.50 81.50 Z" fill="#2563EB" />
                  <g clipPath="url(#clipStoryL)">
                    <rect className="story-l-shimmer" x="45" y="45" width="70" height="18" transform="rotate(-45 78 78)" fill="url(#storyShimmer)" />
                  </g>
                </g>
              </g>
            </g>

            <g clipPath="url(#wordmarkRevealClip)">
              <g className="story-wordmark-slide">
                <path d="M425 -12Q345 -12 277.0 17.0Q209 46 158.0 98.0Q107 150 78.5 220.0Q50 290 50 373Q50 456 77.5 526.5Q105 597 155.5 648.5Q206 700 274.0 728.5Q342 757 422 757Q502 757 565.5 730.0Q629 703 673.0 658.5Q717 614 736 561L615 503Q594 561 544.0 597.0Q494 633 422 633Q352 633 298.5 600.0Q245 567 215.5 509.0Q186 451 186 373Q186 295 216.5 236.5Q247 178 301.0 145.0Q355 112 425 112Q482 112 530.0 134.5Q578 157 607.0 198.5Q636 240 636 297V354L698 300H422V415H772V340Q772 254 743.0 188.0Q714 122 664.5 77.5Q615 33 553.0 10.5Q491 -12 425 -12Z" fill="#FFFFFF" transform="translate(138.20,98.31) scale(0.076000,-0.076000)" />
                <path d="M255 -12Q192 -12 145.5 16.0Q99 44 74.5 94.0Q50 144 50 211V544H181V222Q181 188 194.5 162.5Q208 137 233.5 122.5Q259 108 291 108Q323 108 348.0 122.5Q373 137 387.0 163.0Q401 189 401 225V544H532V0H408V107L419 88Q400 38 356.5 13.0Q313 -12 255 -12Z" fill="#FFFFFF" transform="translate(198.61,98.31) scale(0.076000,-0.076000)" />
                <path d="M61 0V544H184V418L170 439Q185 498 230.0 527.0Q275 556 336 556Q403 556 454.0 521.0Q505 486 520 429L483 426Q508 491 558.0 523.5Q608 556 673 556Q731 556 776.5 530.0Q822 504 848.0 457.5Q874 411 874 350V0H743V319Q743 355 730.0 381.0Q717 407 694.0 421.5Q671 436 638 436Q607 436 583.0 421.5Q559 407 546.0 381.0Q533 355 533 319V0H402V319Q402 355 389.0 381.0Q376 407 352.5 421.5Q329 436 297 436Q266 436 242.0 421.5Q218 407 205.0 381.0Q192 355 192 319V0Z" fill="#FFFFFF" transform="translate(242.68,98.31) scale(0.076000,-0.076000)" />
                <g mask="url(#oCutStory)">
                  <path d="M327 -12Q247 -12 181.5 25.0Q116 62 77.5 126.0Q39 190 39 272Q39 354 77.5 418.0Q116 482 181.0 519.0Q246 556 327 556Q407 556 472.0 519.0Q537 482 575.5 418.5Q614 355 614 272Q614 190 575.0 126.0Q536 62 471.0 25.0Q406 -12 327 -12ZM327 108Q371 108 404.5 129.0Q438 150 457.5 187.5Q477 225 477 272Q477 320 457.5 356.5Q438 393 404.5 414.5Q371 436 327 436Q282 436 248.0 414.5Q214 393 194.5 356.5Q175 320 175 272Q175 225 194.5 187.5Q214 150 248.0 129.0Q282 108 327 108Z" fill="#FFFFFF" transform="translate(311.90,98.31) scale(0.076000,-0.076000)" />
                </g>
                <path d="M88 0V745H548V670H168V411H518V336H168V0Z" fill="#FFFFFF" opacity="0.92" transform="translate(375.76,98.31) scale(0.076000,-0.076000)" />
                <path d="M77 0V757H152V0Z" fill="#FFFFFF" opacity="0.92" transform="translate(419.42,98.31) scale(0.076000,-0.076000)" />
                <path d="M328 -12Q252 -12 190.0 24.5Q128 61 91.5 124.5Q55 188 55 269Q55 349 91.0 412.0Q127 475 188.5 511.5Q250 548 328 548Q406 548 467.5 512.0Q529 476 564.5 413.0Q600 350 600 269Q600 187 563.0 123.5Q526 60 464.5 24.0Q403 -12 328 -12ZM328 63Q382 63 425.5 90.0Q469 117 494.5 164.0Q520 211 520 269Q520 327 494.5 373.0Q469 419 425.5 446.0Q382 473 328 473Q274 473 230.5 446.0Q187 419 161.0 373.0Q135 327 135 269Q135 211 161.0 164.0Q187 117 230.5 90.0Q274 63 328 63Z" fill="#FFFFFF" opacity="0.92" transform="translate(436.32,98.31) scale(0.076000,-0.076000)" />
                <path d="M195 0 11 536H96L248 67H218L361 536H436L579 67H549L702 536H786L602 0H527L388 459H409L270 0Z" fill="#FFFFFF" opacity="0.92" transform="translate(485.60,98.31) scale(0.076000,-0.076000)" />
              </g>
            </g>

            <circle className="story-o-spark" cx="336.71" cy="48" r="14" fill="none" stroke="#60A5FA" strokeWidth="1.6" />
            <polygon className="story-chevron" points="320.98,50.35 336.71,39.33 352.45,50.35 352.45,56.34 336.71,47.31 320.98,56.34" fill="#2563EB" />
          </svg>
                <p className="replay-hint">Toque na cena para rever</p>
              </div>

              <div className="slogan-block">
                <p className="slogan-kicker">Gestão comercial em fluxo</p>
                <h2 className="slogan-headline">
                  Mais velocidade.
                  <span>Menos retrabalho.</span>
                </h2>
                <p className="slogan-sub">
                  Orçamentos, catálogo e pedidos em um só lugar — direto do celular.
                </p>
              </div>
            </div>
          </aside>
        </main>
      </div>

      {/* Modal Legal */}
      <div
        className={`modal-backdrop${legalData ? " is-open" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="modalTitle"
        onClick={(e) => {
          if (e.target === e.currentTarget) setLegalKey(null);
        }}
      >
        <div className="modal-sheet">
          <div className="modal-header">
            <h2 id="modalTitle" className="modal-title">
              {legalData?.title || ""}
            </h2>
            <button
              type="button"
              className="modal-close"
              aria-label="Fechar janela"
              onClick={() => setLegalKey(null)}
            >
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
          </div>
          <p className="modal-body">{legalData?.body || ""}</p>
        </div>
      </div>
    </div>
  );
}
