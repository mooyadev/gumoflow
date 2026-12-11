export const seedProducts = [
  { name: "Lanterna LED tática 500 lm", code: "LT-500", category: "Lanternas", unit: "un", price: 8990, stock: 24, min: 8, photo: "/produtos/lt-500.jpg" },
  { name: "Lanterna de cabeça recarregável", code: "LT-CAB", category: "Lanternas", unit: "un", price: 6450, stock: 18, min: 6, photo: "/produtos/lt-cab.jpg" },
  { name: "Lanterna de emergência 12 LED", code: "LT-EMG", category: "Lanternas", unit: "un", price: 3990, stock: 32, min: 10, photo: "/produtos/lt-emg.jpg" },
  { name: "Pilha AA recarregável (par)", code: "PL-AA", category: "Lanternas", unit: "par", price: 2450, stock: 60, min: 20, photo: "/produtos/pl-aa.jpg" },
  { name: 'Parafuso sextavado 3/8 x 2"', code: "PF-382", category: "Parafusos", unit: "un", price: 190, stock: 800, min: 200, photo: "/produtos/pf-382.jpg" },
  { name: "Parafuso soberba 4 x 40 mm (cx 100)", code: "PF-440", category: "Parafusos", unit: "cx", price: 3250, stock: 40, min: 10, photo: "/produtos/pf-440.jpg" },
  { name: "Arruela lisa 3/8", code: "AR-38", category: "Parafusos", unit: "un", price: 45, stock: 1200, min: 300, photo: "/produtos/ar-38.jpg" },
  { name: "Porca sextavada 3/8", code: "PR-38", category: "Parafusos", unit: "un", price: 75, stock: 900, min: 200, photo: "/produtos/pr-38.jpg" },
  { name: "Prego 18 x 27 (kg)", code: "PG-1827", category: "Parafusos", unit: "kg", price: 2190, stock: 45, min: 15, photo: "/produtos/pg-1827.jpg" },
  { name: "Bucha de nylon 8 mm (cx 50)", code: "BC-08", category: "Fixação", unit: "cx", price: 1890, stock: 35, min: 10, photo: "/produtos/bc-08.jpg" },
  { name: "Fita isolante 20 m", code: "FT-20", category: "Elétrica", unit: "un", price: 1290, stock: 50, min: 15, photo: "/produtos/ft-20.jpg" },
  { name: "Cabo flexível 2,5 mm (rolo 100 m)", code: "CB-25", category: "Elétrica", unit: "rolo", price: 24900, stock: 6, min: 2, photo: "/produtos/cb-25.jpg" },
  { name: "Lâmpada LED 9 W E27", code: "LP-09", category: "Elétrica", unit: "un", price: 990, stock: 120, min: 30, photo: "/produtos/lp-09.jpg" },
  { name: "Cimento CP II 50 kg", code: "CM-50", category: "Construção", unit: "sc", price: 3890, stock: 80, min: 25, photo: "/produtos/cm-50.jpg" },
  { name: "Areia média (m³)", code: "AR-03", category: "Construção", unit: "m³", price: 12500, stock: 10, min: 3, photo: "/produtos/ar-03.jpg" },
  { name: "Tinta acrílica branca 18 L", code: "TN-18", category: "Construção", unit: "un", price: 21900, stock: 8, min: 3, photo: "/produtos/tn-18.jpg" },
  { name: "Furadeira de impacto 650 W", code: "FR-650", category: "Ferramentas", unit: "un", price: 28900, stock: 5, min: 2, photo: "/produtos/fr-650.jpg" },
  { name: 'Serra circular 7 1/4"', code: "SR-714", category: "Ferramentas", unit: "un", price: 34900, stock: 3, min: 2, photo: "/produtos/sr-714.jpg" },
];

export const seedClients = [
  { name: "Construtora Vale Verde", phone: "(11) 98888-1010", document: "12.345.678/0001-90", address: "Rua das Acácias, 120 - São Paulo/SP" },
  { name: "Marcenaria Bom Corte", phone: "(11) 97777-2020", document: null, address: "Av. Central, 45 - Osasco/SP" },
  { name: "Condomínio Jardim Azul", phone: "(11) 96666-3030", document: null, address: "Rua Ipê, 300 - São Paulo/SP" },
  { name: "Elétrica Rápida ME", phone: "(11) 95555-4040", document: "98.765.432/0001-10", address: "Rua do Comércio, 88 - Carapicuíba/SP" },
  { name: "João Batista (autônomo)", phone: "(11) 94444-5050", document: null, address: "Rua Sete, 12 - Cotia/SP" },
];

export const seedOrders = [
  {
    clientIndex: 0,
    status: "orcamento",
    daysAgo: 2,
    items: [
      { code: "PF-382", quantity: 100 },
      { code: "CM-50", quantity: 10 },
      { code: "FT-20", quantity: 4 },
    ],
  },
  {
    clientIndex: 1,
    status: "aprovado",
    daysAgo: 5,
    items: [
      { code: "LT-500", quantity: 2 },
      { code: "PL-AA", quantity: 4 },
    ],
  },
];
